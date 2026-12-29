//! Agent loop of the teaching engine (`docs/LEHRMOTOR-SPEZ.md` §3.1, §3.5, §5).
//!
//! The session log is the only truth: every request rebuilds the conversation from the
//! `agent_*` events in `sitzungen/` ([`lade`]), saves the input before any model runs, and
//! appends each model message and each tool result as soon as it exists. A crash therefore costs
//! at most the call that was running. Prices are never written; [`Turn::kosten_usd`] computes
//! them from the logged tokens when read. Format: `docs/format/agent.md`.

pub mod ace;
pub mod assembler;
pub mod aufwand;
pub mod denker;
pub mod kacheln;
pub mod muendlich_modus;

pub use assembler::{AktiveRegel, AssemblerErgebnis, ZugKontext, DIDAKTIK_KOPF};
pub use aufwand::{
    ist_fachfrage, klassifiziere_aufwand, klassifiziere_frei, klassifiziere_zug,
    teile_cache_prefix, Aufwand,
};
pub use denker::{
    denker_modell_fuer, denker_werkzeug_def, frage_denker, DenkerWache, DENKER_AUFWAND,
    DENKER_KEIN_MODELL, DENKER_LEERE_FRAGE, DENKER_LIMIT_ERREICHT, DENKER_REKURSION_BLOCKIERT,
    DENKER_WERKZEUG, DENKER_ZWECK, MAX_DENKER_AUFRUFE_PRO_ZUG,
};

use std::collections::BTreeSet;
use std::sync::Mutex;

use lern_core::dialog::{
    Bitte, Ergebnis, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugAufruf, WerkzeugDef,
    Werkzeugkasten,
};
use lern_core::ki::{self, Verbrauch};
pub use lern_core::korrektur::{bild_anhaenge_pruefen, BildAnhang, Foto, MAX_BILD_ANHAENGE};
use lern_core::log::{self, Event};
use lern_core::{Id, Vault};
use lern_ki_http::{bezahlt_mit_aufwand, budget_stopp, gesagt, Anbieter, HttpFehler, TutorFehler};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const ORDNER: &str = "sitzungen";
/// `zweck` in `ausgaben/`.
pub const ZWECK: &str = "agent";
/// Calls per turn; the last one has no tools, so a turn always ends in words.
pub const MAX_RUNDEN: usize = 8;
/// Result of a tool call that has none in the log (crash or cut turn). The API refuses a
/// `tool_use` without its `tool_result`.
pub const UNTERBROCHEN: &str = "Unterbrochen: Dieser Werkzeugaufruf hat kein Ergebnis bekommen.";

/// Wording is German because the app shows these messages as they are.
#[derive(Debug, thiserror::Error)]
pub enum AgentFehler {
    #[error("Modelle nicht eingerichtet: Für den Platz „{0}“ ist kein Modell gewählt.")]
    NichtEingerichtet(&'static str),
    #[error("Die Eingabe ist leer.")]
    LeereEingabe,
    #[error("In dieser Sitzung läuft schon ein Zug.")]
    LaeuftSchon,
    #[error("Diese Sitzung gibt es nicht.")]
    Unbekannt,
    #[error(transparent)]
    Ki(#[from] ki::KiFehler),
    #[error(transparent)]
    Kern(#[from] lern_core::Error),
    #[error(transparent)]
    Tutor(#[from] TutorFehler),
    #[error(transparent)]
    Http(#[from] HttpFehler),
}

pub type Result<T> = std::result::Result<T, AgentFehler>;

pub(crate) fn ist_englisch(sprache: &str) -> bool {
    sprache.trim().to_ascii_lowercase().starts_with("en")
}

fn http_code(e: &HttpFehler) -> &'static str {
    match e {
        HttpFehler::Unberechtigt => "HTTP_UNBERECHTIGT",
        HttpFehler::Guthaben => "HTTP_GUTHABEN",
        HttpFehler::ModellUnbekannt => "HTTP_MODELL_UNBEKANNT",
        HttpFehler::ZuViele { .. } => "HTTP_ZU_VIELE",
        HttpFehler::Server { .. } => "HTTP_SERVER",
        HttpFehler::Anfrage { .. } => "HTTP_ANFRAGE",
        HttpFehler::KeineVerbindung(_) => "HTTP_KEINE_VERBINDUNG",
        HttpFehler::Netz(_) => "HTTP_NETZ",
        HttpFehler::Stream { .. } => "HTTP_STREAM",
        HttpFehler::Api { .. } => "HTTP_API",
        HttpFehler::Einrichtung(_) => "HTTP_EINRICHTUNG",
        HttpFehler::Motor(_) => "HTTP_MOTOR",
    }
}

fn http_meldung(e: &HttpFehler, sprache: &str) -> String {
    if !ist_englisch(sprache) {
        return e.to_string();
    }
    match e {
        HttpFehler::Unberechtigt => "The API key was rejected.".into(),
        HttpFehler::Guthaben => {
            "Credits or quota for this provider are exhausted. Please check your account.".into()
        }
        HttpFehler::ModellUnbekannt => {
            "The configured model ID was not recognized by the provider. Please check the model ID or choose a preset.".into()
        }
        HttpFehler::ZuViele { .. } => "Too many requests. Please try again later.".into(),
        HttpFehler::Server { status } => {
            format!("The AI service is currently having a problem ({status}).")
        }
        HttpFehler::Anfrage { status, meldung } => {
            format!("The request was rejected ({status}): {meldung}")
        }
        HttpFehler::KeineVerbindung(m) => format!("No connection to the AI service: {m}"),
        HttpFehler::Netz(m) => format!("Network error reaching the AI service: {m}"),
        HttpFehler::Stream { meldung, .. } => format!("The response was interrupted: {meldung}"),
        HttpFehler::Api { typ, meldung, .. } => {
            format!("The AI service reported {typ}: {meldung}")
        }
        HttpFehler::Einrichtung(m) => format!("Could not set up the HTTP client: {m}"),
        HttpFehler::Motor(m) => m.clone(),
    }
}

fn tutor_code(e: &TutorFehler) -> &'static str {
    match e {
        TutorFehler::LeereFrage => "TUTOR_LEERE_FRAGE",
        TutorFehler::Beschaeftigt => "TUTOR_BESCHAEFTIGT",
        TutorFehler::BudgetStopp { .. } => "TUTOR_BUDGET_STOPP",
        TutorFehler::ProbeUngueltig { .. } => "TUTOR_PROBE_UNGUELTIG",
        TutorFehler::Gefuehrt(_) => "TUTOR_GEFUEHRT",
        TutorFehler::Ki(k) => k.code(),
        TutorFehler::Http(h) => http_code(h),
    }
}

fn tutor_meldung(e: &TutorFehler, sprache: &str) -> String {
    match e {
        TutorFehler::Ki(k) => return k.meldung(sprache),
        TutorFehler::Http(h) => return http_meldung(h, sprache),
        _ => {}
    }
    if !ist_englisch(sprache) {
        return e.to_string();
    }
    match e {
        TutorFehler::LeereFrage => "The question is empty.".into(),
        TutorFehler::Beschaeftigt => "The tutor is still replying. One moment.".into(),
        TutorFehler::BudgetStopp { ausgegeben, budget } => format!(
            "Budget stop: ${ausgegeben:.2} of ${budget:.2} spent, the next call no longer fits. \
             The session stays saved and can resume once the budget is raised (Settings › Learning)."
        ),
        TutorFehler::ProbeUngueltig {
            meldung,
            kosten_usd,
        } => format!("{meldung} The call cost ${kosten_usd:.2}."),
        TutorFehler::Gefuehrt(_) => "Guided session error.".into(),
        TutorFehler::Ki(_) | TutorFehler::Http(_) => unreachable!(),
    }
}

impl AgentFehler {
    pub fn code(&self) -> &'static str {
        match self {
            AgentFehler::NichtEingerichtet(_) => "AGENT_NICHT_EINGERICHTET",
            AgentFehler::LeereEingabe => "AGENT_LEERE_EINGABE",
            AgentFehler::LaeuftSchon => "AGENT_LAEUFT_SCHON",
            AgentFehler::Unbekannt => "AGENT_UNBEKANNT",
            AgentFehler::Ki(e) => e.code(),
            AgentFehler::Kern(e) => e.code(),
            AgentFehler::Tutor(e) => tutor_code(e),
            AgentFehler::Http(e) => http_code(e),
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        match self {
            AgentFehler::Ki(e) => return e.meldung(sprache),
            AgentFehler::Kern(e) => return e.meldung(sprache),
            AgentFehler::Tutor(e) => return tutor_meldung(e, sprache),
            AgentFehler::Http(e) => return http_meldung(e, sprache),
            _ => {}
        }
        if !ist_englisch(sprache) {
            return self.to_string();
        }
        match self {
            AgentFehler::NichtEingerichtet(platz) => {
                let slot = match *platz {
                    "stark" => "strong",
                    "günstig" => "fast",
                    "Vision" => "vision",
                    andere => andere,
                };
                format!("Models not configured: no model selected for slot \"{slot}\".")
            }
            AgentFehler::LeereEingabe => "The input is empty.".into(),
            AgentFehler::LaeuftSchon => "A turn is already running in this session.".into(),
            AgentFehler::Unbekannt => "This session does not exist.".into(),
            AgentFehler::Ki(_)
            | AgentFehler::Kern(_)
            | AgentFehler::Tutor(_)
            | AgentFehler::Http(_) => unreachable!(),
        }
    }
}

// ---------------------------------------------------------------------------
// Model slots and tools

/// The three model slots (§3.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platz {
    /// Conversation and the practice pipeline.
    Stark,
    /// Background work where possible.
    Guenstig,
    /// Figures and page images.
    Vision,
}

/// Which model sits in which slot. Empty slots stay empty: there is no silent fallback.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Modelle {
    pub stark: Option<String>,
    pub guenstig: Option<String>,
    pub vision: Option<String>,
}

impl Modelle {
    pub fn fuer(&self, platz: Platz) -> Result<&str> {
        let (wahl, name) = match platz {
            Platz::Stark => (&self.stark, "stark"),
            Platz::Guenstig => (&self.guenstig, "günstig"),
            Platz::Vision => (&self.vision, "Vision"),
        };
        wahl.as_deref()
            .filter(|m| !m.trim().is_empty())
            .ok_or(AgentFehler::NichtEingerichtet(name))
    }
}

type Ausfuehrung = Box<dyn FnMut(&Value) -> Ergebnis + Send>;

/// The tools of an agent and the model slots its tools may use.
pub struct Registry {
    pub modelle: Modelle,
    werkzeuge: Vec<(WerkzeugDef, Ausfuehrung)>,
}

impl Registry {
    pub fn neu(modelle: Modelle) -> Self {
        Registry {
            modelle,
            werkzeuge: Vec::new(),
        }
    }

    /// A later tool with the same name replaces the earlier one.
    pub fn melde(
        &mut self,
        def: WerkzeugDef,
        ausfuehrung: impl FnMut(&Value) -> Ergebnis + Send + 'static,
    ) {
        self.werkzeuge.retain(|(d, _)| d.name != def.name);
        self.werkzeuge.push((def, Box::new(ausfuehrung)));
    }

    pub fn hat(&self, name: &str) -> bool {
        self.werkzeuge.iter().any(|(d, _)| d.name == name)
    }
}

impl Werkzeugkasten for Registry {
    fn werkzeuge(&self) -> Vec<WerkzeugDef> {
        self.werkzeuge.iter().map(|(d, _)| d.clone()).collect()
    }

    fn ausfuehren(&mut self, aufruf: &WerkzeugAufruf) -> Ergebnis {
        let Some((def, f)) = self
            .werkzeuge
            .iter_mut()
            .find(|(d, _)| d.name == aufruf.name)
        else {
            return Ergebnis::nein(format!("Unbekanntes Werkzeug {}.", aufruf.name));
        };
        match repariere(&aufruf.eingabe, &def.schema) {
            Some(eingabe) => f(&eingabe),
            None => Ergebnis::nein("Die Argumente müssen ein JSON-Objekt sein."),
        }
    }
}

/// The one place that mends tool arguments (§3.1): an object sent as a string, and a property
/// that the schema wants as object or array but came as JSON text. Anything else that is not an
/// object goes back to the model as an error, so it can try again.
pub(crate) fn repariere(eingabe: &Value, schema: &Value) -> Option<Value> {
    let mut e = match eingabe {
        Value::Null => json!({}),
        Value::String(s) => serde_json::from_str(s).ok()?,
        v => v.clone(),
    };
    let obj = e.as_object_mut()?;
    for (k, v) in obj.iter_mut() {
        let want = schema["properties"][k]["type"].as_str();
        if let (Some(t @ ("object" | "array")), Value::String(s)) = (want, &*v) {
            if let Ok(p) = serde_json::from_str::<Value>(s) {
                if (t == "object" && p.is_object()) || (t == "array" && p.is_array()) {
                    *v = p;
                }
            }
        }
    }
    Some(e)
}

// ---------------------------------------------------------------------------
// One turn at a time

static LAUFEND: Mutex<BTreeSet<Id>> = Mutex::new(BTreeSet::new());

/// Holds the turn of one session; dropping it frees the session.
#[derive(Debug)]
pub struct Sperre {
    sitzung: Id,
    datei: Option<std::fs::File>,
    #[cfg(unix)]
    pfad: Option<std::path::PathBuf>,
}

impl Drop for Sperre {
    fn drop(&mut self) {
        #[cfg(unix)]
        if let Some(pfad) = self.pfad.take() {
            // Remove while holding the lock; concurrent openers verify their inode matches the
            // path after locking so an unlinked inode can never grant a second lock.
            let _ = std::fs::remove_file(&pfad);
        }
        if let Some(d) = self.datei.take() {
            let _ = d.unlock();
        }
        LAUFEND
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.sitzung);
    }
}

/// At most one turn per session and process (§3.1).
pub fn belege(sitzung: Id) -> Result<Sperre> {
    let mut laufend = LAUFEND.lock().unwrap_or_else(|e| e.into_inner());
    if !laufend.insert(sitzung) {
        return Err(AgentFehler::LaeuftSchon);
    }
    Ok(Sperre {
        sitzung,
        datei: None,
        #[cfg(unix)]
        pfad: None,
    })
}

/// Device-wide lock for one session in `vault`: combines the in-process guard with an OS file lock
/// under `.lern/` so concurrent processes cannot interleave turns on the same session.
pub fn belege_im_vault(vault: &Vault, sitzung: Id) -> Result<Sperre> {
    let mut sperre = belege(sitzung)?;
    let pfad = vault
        .root()
        .join(".lern")
        .join(format!("agent-{sitzung}.lock"));
    if let Some(ordner) = pfad.parent() {
        std::fs::create_dir_all(ordner).map_err(|source| {
            AgentFehler::Kern(lern_core::Error::Io {
                path: ordner.to_path_buf(),
                source,
            })
        })?;
    }
    #[cfg_attr(not(unix), allow(clippy::never_loop))]
    loop {
        let datei = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&pfad)
            .map_err(|source| {
                AgentFehler::Kern(lern_core::Error::Io {
                    path: pfad.clone(),
                    source,
                })
            })?;
        match datei.try_lock() {
            Ok(()) => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    let fd_meta = datei.metadata().map_err(|source| {
                        let _ = datei.unlock();
                        AgentFehler::Kern(lern_core::Error::Io {
                            path: pfad.clone(),
                            source,
                        })
                    })?;
                    match std::fs::metadata(&pfad) {
                        Ok(pm) if pm.dev() == fd_meta.dev() && pm.ino() == fd_meta.ino() => {}
                        Ok(_) => {
                            let _ = datei.unlock();
                            continue;
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                            let _ = datei.unlock();
                            continue;
                        }
                        Err(source) => {
                            let _ = datei.unlock();
                            return Err(AgentFehler::Kern(lern_core::Error::Io {
                                path: pfad,
                                source,
                            }));
                        }
                    }
                    sperre.pfad = Some(pfad);
                }
                sperre.datei = Some(datei);
                return Ok(sperre);
            }
            Err(std::fs::TryLockError::WouldBlock) => return Err(AgentFehler::LaeuftSchon),
            Err(std::fs::TryLockError::Error(source)) => {
                return Err(AgentFehler::Kern(lern_core::Error::Io {
                    path: pfad,
                    source,
                }))
            }
        }
    }
}

// ---------------------------------------------------------------------------
// The session log

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "lowercase")]
enum Gespeichert {
    Text {
        text: String,
    },
    Aufruf {
        id: String,
        name: String,
        eingabe: Value,
    },
    Ergebnis {
        id: String,
        text: String,
        fehler: bool,
    },
}

fn gespeichert(t: &Teil) -> Option<Gespeichert> {
    Some(match t {
        Teil::Text(text) => Gespeichert::Text { text: text.clone() },
        Teil::Aufruf(a) => Gespeichert::Aufruf {
            id: a.id.clone(),
            name: a.name.clone(),
            eingabe: a.eingabe.clone(),
        },
        Teil::Ergebnis { id, text, fehler } => Gespeichert::Ergebnis {
            id: id.clone(),
            text: text.clone(),
            fehler: *fehler,
        },
        // Binary data never goes into the log; the agent takes text only.
        Teil::Bild { .. } => return None,
    })
}

fn teil(g: Gespeichert) -> Teil {
    match g {
        Gespeichert::Text { text } => Teil::Text(text),
        Gespeichert::Aufruf { id, name, eingabe } => {
            Teil::Aufruf(WerkzeugAufruf { id, name, eingabe })
        }
        Gespeichert::Ergebnis { id, text, fehler } => Teil::Ergebnis { id, text, fehler },
    }
}

/// A session as rebuilt from its log.
#[derive(Debug, Clone, PartialEq)]
pub struct Sitzung {
    pub id: Id,
    /// The strong model at the start, stamped into the session.
    pub modell: String,
    /// Ready to send: every tool call has a result and the roles alternate.
    pub nachrichten: Vec<Nachricht>,
}

/// Starts a session with the strong model as its stamp. Without one nothing is written.
pub fn starte(vault: &Vault, modelle: &Modelle) -> Result<Id> {
    let modell = modelle.fuer(Platz::Stark)?;
    let id = Id::new();
    schreibe(vault, id, "agent_start", json!({"modell": modell}))?;
    Ok(id)
}

fn schreibe(vault: &Vault, sitzung: Id, art: &str, felder: Value) -> Result<()> {
    let Value::Object(mut e) = felder else {
        unreachable!("events are built as objects");
    };
    e.insert("art".into(), art.into());
    e.insert("sitzung".into(), sitzung.to_string().into());
    log::append(&vault.path(ORDNER), &ki::geraet(vault)?, e)?;
    Ok(())
}

/// Appends a message and returns its id.
fn schreibe_nachricht(vault: &Vault, sitzung: Id, n: &Nachricht) -> Result<Id> {
    let id = Id::new();
    let rolle = match n.rolle {
        Rolle::Nutzer => "nutzer",
        Rolle::Modell => "modell",
    };
    let teile: Vec<Gespeichert> = n.teile.iter().filter_map(gespeichert).collect();
    let mut felder = json!({"id": id.to_string(), "rolle": rolle, "teile": teile});
    if let Some(roh) = &n.roh {
        felder["roh"] = roh.clone();
    }
    schreibe(vault, sitzung, "agent_nachricht", felder)?;
    Ok(id)
}

fn ereignisse(vault: &Vault, sitzung: Id) -> Result<Vec<Event>> {
    let kennung = sitzung.to_string();
    Ok(log::read_all(&vault.path(ORDNER))?
        .events
        .into_iter()
        .filter(|e| e.get("sitzung").and_then(Value::as_str) == Some(kennung.as_str()))
        .collect())
}

/// Rebuilds a session from the log. A message line that does not parse is skipped, like a
/// torn line.
pub fn lade(vault: &Vault, sitzung: Id) -> Result<Sitzung> {
    let mut modell = None;
    let mut nachrichten = Vec::new();
    for e in ereignisse(vault, sitzung)? {
        match e.get("art").and_then(Value::as_str) {
            Some("agent_start") => {
                modell = e.get("modell").and_then(Value::as_str).map(String::from);
            }
            Some("agent_nachricht") => {
                let rolle = match e.get("rolle").and_then(Value::as_str) {
                    Some("nutzer") => Rolle::Nutzer,
                    Some("modell") => Rolle::Modell,
                    _ => continue,
                };
                let Ok(teile) = serde_json::from_value::<Vec<Gespeichert>>(
                    e.get("teile").cloned().unwrap_or_default(),
                ) else {
                    continue;
                };
                nachrichten.push(Nachricht {
                    rolle,
                    teile: teile.into_iter().map(teil).collect(),
                    roh: e.get("roh").filter(|v| !v.is_null()).cloned(),
                });
            }
            _ => {}
        }
    }
    Ok(Sitzung {
        id: sitzung,
        modell: modell.ok_or(AgentFehler::Unbekannt)?,
        nachrichten: ordne(nachrichten),
    })
}

/// Makes a rebuilt history sendable: an empty model answer is left out (the API refuses empty
/// content, and the session would fail on every later turn), a tool call without result gets
/// [`UNTERBROCHEN`], and user messages in a row (a turn whose model call failed) become one,
/// results first.
fn ordne(nachrichten: Vec<Nachricht>) -> Vec<Nachricht> {
    let mut aus: Vec<Nachricht> = Vec::new();
    let mut offen: Vec<String> = Vec::new();
    for n in nachrichten {
        match n.rolle {
            Rolle::Modell if leer(&n) => {}
            Rolle::Modell => {
                schliesse(&mut aus, &mut offen);
                offen = n
                    .teile
                    .iter()
                    .filter_map(|t| match t {
                        Teil::Aufruf(a) => Some(a.id.clone()),
                        _ => None,
                    })
                    .collect();
                aus.push(n);
            }
            Rolle::Nutzer => {
                let mut hat_nicht_ergebnis = false;
                let mut teile = Vec::with_capacity(n.teile.len());
                for t in n.teile {
                    match &t {
                        Teil::Ergebnis { id, .. } => {
                            if let Some(pos) = offen.iter().position(|o| o == id) {
                                offen.remove(pos);
                                teile.push(t);
                            }
                        }
                        _ => {
                            hat_nicht_ergebnis = true;
                            teile.push(t);
                        }
                    }
                }
                if hat_nicht_ergebnis {
                    schliesse(&mut aus, &mut offen);
                }
                if teile.is_empty() {
                    continue;
                }
                match aus.last_mut() {
                    Some(l) if l.rolle == Rolle::Nutzer => l.teile.extend(teile),
                    _ => aus.push(Nachricht {
                        rolle: Rolle::Nutzer,
                        teile,
                        roh: n.roh,
                    }),
                }
            }
        }
    }
    schliesse(&mut aus, &mut offen);
    aus
}

/// Nothing to send back: `roh` is what goes out when it is there.
fn leer(n: &Nachricht) -> bool {
    match &n.roh {
        Some(Value::Array(a)) => a.is_empty(),
        Some(_) => false,
        None => n.teile.is_empty(),
    }
}

/// Answers the open calls of the last model message in a user message right after it.
fn schliesse(aus: &mut Vec<Nachricht>, offen: &mut Vec<String>) {
    if offen.is_empty() {
        return;
    }
    let ergebnisse: Vec<Teil> = offen
        .drain(..)
        .map(|id| Teil::Ergebnis {
            id,
            text: UNTERBROCHEN.into(),
            fehler: true,
        })
        .collect();
    match aus.last_mut() {
        Some(l) if l.rolle == Rolle::Nutzer => l.teile.extend(ergebnisse),
        _ => aus.push(Nachricht {
            rolle: Rolle::Nutzer,
            teile: ergebnisse,
            roh: None,
        }),
    }
}

// ---------------------------------------------------------------------------
// Usage per turn

/// One turn as logged: every model call is a step.
#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub turn: Id,
    /// The user message that started it.
    pub nachricht: Id,
    pub modell: String,
    pub schritte: Vec<Verbrauch>,
}

impl Turn {
    /// From the current price table; nothing about money is ever stored.
    pub fn kosten_usd(&self) -> f64 {
        self.schritte
            .iter()
            .map(|v| v.kosten_usd(&self.modell))
            .sum()
    }
}

/// All turns of a session, oldest first. A line that does not parse is skipped.
pub fn turns(vault: &Vault, sitzung: Id) -> Result<Vec<Turn>> {
    Ok(ereignisse(vault, sitzung)?
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("agent_turn"))
        .filter_map(|e| {
            let id = |k: &str| e.get(k)?.as_str()?.parse::<Id>().ok();
            Some(Turn {
                turn: id("turn")?,
                nachricht: id("nachricht")?,
                modell: e.get("modell")?.as_str()?.to_string(),
                schritte: serde_json::from_value(e.get("schritte")?.clone()).ok()?,
            })
        })
        .collect())
}

// ---------------------------------------------------------------------------
// The loop

/// A finished turn.
#[derive(Debug, Clone, PartialEq)]
pub struct AgentAntwort {
    pub text: String,
    pub stop: Stop,
    pub kosten_usd: f64,
    /// Problems after a paid call; the answer is still valid.
    pub warnungen: Vec<String>,
}

/// One request: lock → rebuild from the log → save the input → up to [`MAX_RUNDEN`] calls,
/// each answer and each tool result saved as it comes → usage of the turn into the log.
///
/// `anbieter` gets the model stamped into the session. Text deltas go to `text`. If a call fails,
/// the turn is logged with the steps it had and the error comes back; the log stays sendable.
#[allow(clippy::too_many_arguments)]
pub async fn zug<A, F>(
    vault: &Vault,
    sitzung: Id,
    registry: &mut Registry,
    system: &str,
    prompt_version: u32,
    eingabe: &str,
    anbieter: F,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<AgentAntwort>
where
    A: Anbieter,
    F: FnOnce(&str) -> std::result::Result<A, HttpFehler>,
{
    zug_mit_bildern(
        vault,
        sitzung,
        registry,
        system,
        prompt_version,
        eingabe,
        &[],
        anbieter,
        text,
    )
    .await
}

/// Like [`zug`], with optional validated [`Foto`] attachments sent as multimodal `Teil::Bild`
/// parts on the user message. Binary data is never persisted to the session log.
#[allow(clippy::too_many_arguments)]
pub async fn zug_mit_bildern<A, F>(
    vault: &Vault,
    sitzung: Id,
    registry: &mut Registry,
    system: &str,
    prompt_version: u32,
    eingabe: &str,
    bilder: &[Foto],
    anbieter: F,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<AgentAntwort>
where
    A: Anbieter,
    F: FnOnce(&str) -> std::result::Result<A, HttpFehler>,
{
    zug_mit_denker(
        vault,
        sitzung,
        registry,
        system,
        prompt_version,
        eingabe,
        bilder,
        anbieter,
        None::<fn(&str) -> std::result::Result<lern_ki_http::Client, HttpFehler>>,
        text,
    )
    .await
}

/// Like [`zug_mit_bildern`], additionally wiring the on-demand [`DENKER_WERKZEUG`] tool when
/// `denker_anbieter` is supplied and `registry.modelle.stark` differs from the active model.
#[allow(clippy::too_many_arguments)]
pub async fn zug_mit_denker<A, F, D, G>(
    vault: &Vault,
    sitzung: Id,
    registry: &mut Registry,
    system: &str,
    prompt_version: u32,
    eingabe: &str,
    bilder: &[Foto],
    anbieter: F,
    denker_anbieter: Option<G>,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<AgentAntwort>
where
    A: Anbieter,
    F: FnOnce(&str) -> std::result::Result<A, HttpFehler>,
    D: Anbieter,
    G: FnOnce(&str) -> std::result::Result<D, HttpFehler>,
{
    zug_mit_kontext(
        vault,
        sitzung,
        registry,
        system,
        prompt_version,
        eingabe,
        bilder,
        anbieter,
        denker_anbieter,
        &ZugKontext::default(),
        text,
    )
    .await
}

struct TurnLog<'a> {
    vault: &'a Vault,
    sitzung: Id,
    nachricht: Id,
    modell: &'a str,
    schritte: Vec<Verbrauch>,
    geschrieben: bool,
}

impl TurnLog<'_> {
    fn schreibe(&mut self, warnungen: &mut Vec<String>) {
        if self.geschrieben {
            return;
        }
        self.geschrieben = true;
        let turn = json!({
            "turn": Id::new().to_string(),
            "nachricht": self.nachricht.to_string(),
            "modell": self.modell,
            "schritte": &self.schritte,
        });
        // The calls are paid and logged in `ausgaben/`; a lost usage line must not cost the answer.
        if let Err(e) = schreibe(self.vault, self.sitzung, "agent_turn", turn) {
            warnungen.push(format!("Verbrauch des Zugs nicht geschrieben: {e}"));
        }
    }
}

impl Drop for TurnLog<'_> {
    fn drop(&mut self) {
        if !self.geschrieben && !self.schritte.is_empty() {
            let mut ignoriert = Vec::new();
            self.schreibe(&mut ignoriert);
        }
    }
}

fn letzte_modellantwort(nachrichten: &[Nachricht]) -> String {
    nachrichten
        .iter()
        .rev()
        .find(|n| n.rolle == Rolle::Modell)
        .map(|n| {
            n.teile
                .iter()
                .filter_map(|t| match t {
                    Teil::Text(s) => Some(s.as_str()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

/// Checks buffered text for repetition, runs the didactics policy on the model's answer, and
/// updates `antwort` in place. Returns buffered text to emit to the caller, if any.
#[allow(clippy::too_many_arguments)]
fn bereinige_antwort(
    antwort: &mut Nachricht,
    roh_text: &str,
    runde_text: &str,
    wiederholung_basis: Option<&str>,
    formel_referenz: &str,
    didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
    ist_werkzeugrunde: bool,
    vault: &Vault,
) -> Option<String> {
    let mut unterdrueckt = false;
    let mut ausgabe_text = None;
    if let Some(basis) = wiederholung_basis.filter(|_| !runde_text.trim().is_empty()) {
        if lern_core::dialog::ist_wiederholung_mit_referenz(basis, formel_referenz, runde_text) {
            unterdrueckt = true;
        } else {
            ausgabe_text = Some(runde_text.to_string());
        }
    }
    if unterdrueckt {
        antwort.teile.retain(|t| !matches!(t, Teil::Text(_)));
        if antwort.teile.is_empty() {
            antwort.roh = None;
        }
        return None;
    }
    if !roh_text.trim().is_empty() {
        if let Some(policy) = didaktik {
            let bericht = lern_core::didaktik_policy::pruefe_ausgabe(roh_text, policy);
            // Internal diagnostics: `warnungen` of the turn would show in the chat.
            for w in bericht.warnungen() {
                lern_core::applog::schreibe(vault, "Didaktik-Guardrail", &w);
            }
            if bericht.bereinigter_text != roh_text {
                antwort.teile.retain(|t| !matches!(t, Teil::Text(_)));
                let sauber = (!bericht.bereinigter_text.trim().is_empty())
                    .then_some(bericht.bereinigter_text);
                if ausgabe_text.is_some() {
                    ausgabe_text = sauber.clone();
                }
                if let Some(t) = sauber {
                    antwort.teile.insert(0, Teil::Text(t));
                }
                // Keep provider raw blocks on tool rounds so thinking signatures stay valid.
                if !ist_werkzeugrunde {
                    antwort.roh = None;
                }
            }
        }
    }
    ausgabe_text
}

/// Records formula references from successful board writes and returns whether all calls in the
/// round were successful non-read tools.
fn aktualisiere_schreib_stand(
    aufrufe: &[WerkzeugAufruf],
    teile: &[Teil],
    formel_referenz: &mut String,
) -> bool {
    for (t, a) in teile.iter().zip(aufrufe) {
        if matches!(t, Teil::Ergebnis { fehler: false, .. })
            && lern_core::dialog::ist_brett_schreibwerkzeug(&a.name)
        {
            let r = lern_core::dialog::json_formel_referenz(&a.eingabe);
            if !r.is_empty() {
                if !formel_referenz.is_empty() {
                    formel_referenz.push('\0');
                }
                formel_referenz.push_str(&r);
            }
        }
    }
    !aufrufe.is_empty()
        && teile
            .iter()
            .all(|t| matches!(t, Teil::Ergebnis { fehler: false, .. }))
        && aufrufe.iter().all(|a| {
            lern_core::skills::werkzeug(&a.name)
                .is_some_and(|w| w.klasse != lern_core::skills::Klasse::Lesen)
        })
}

/// Like [`zug_mit_denker`], passing explicit [`ZugKontext`] (Top-3 routing stand/context, seed,
/// and active ACE rules) into [`assembler::baue_system`].
#[allow(clippy::too_many_arguments)]
pub async fn zug_mit_kontext<A, F, D, G>(
    vault: &Vault,
    sitzung: Id,
    registry: &mut Registry,
    system: &str,
    prompt_version: u32,
    eingabe: &str,
    bilder: &[Foto],
    anbieter: F,
    mut denker_anbieter: Option<G>,
    kontext: &ZugKontext<'_>,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<AgentAntwort>
where
    A: Anbieter,
    F: FnOnce(&str) -> std::result::Result<A, HttpFehler>,
    D: Anbieter,
    G: FnOnce(&str) -> std::result::Result<D, HttpFehler>,
{
    if eingabe.trim().is_empty() && bilder.is_empty() {
        return Err(AgentFehler::LeereEingabe);
    }
    let _sperre = belege_im_vault(vault, sitzung)?;
    let mut s = lade(vault, sitzung)?;
    // Build the provider before persisting the user message so a missing key leaves no orphan.
    let anbieter = anbieter(&s.modell)?;
    let denker_modell = denker::denker_modell_fuer(&registry.modelle, anbieter.modell_name())
        .filter(|_| denker_anbieter.is_some())
        .map(str::to_string);
    let mut werkzeuge = registry.werkzeuge();
    if denker_modell.is_some() && !registry.hat(denker::DENKER_WERKZEUG) {
        werkzeuge.push(denker::denker_werkzeug_def());
    }
    let denker_wache = denker::DenkerWache::default();
    let nutzer_text = if eingabe.trim().is_empty() {
        "Schau dir das Bild an."
    } else {
        eingabe.trim()
    };
    let aufwand = aufwand::klassifiziere_zug(eingabe, !bilder.is_empty());
    let (system_stabil, ansicht) = aufwand::teile_cache_prefix(system);
    let system_stabil = assembler::baue_system(vault, sitzung, &system_stabil, kontext);
    let mut eingabe = Nachricht::nutzer(nutzer_text);
    for b in bilder {
        eingabe.teile.push(Teil::Bild {
            medientyp: b.medientyp.clone(),
            daten: b.daten.clone(),
        });
    }
    // Save first: if this fails, no model runs. Transient view context stays out of the log so
    // earlier turns never carry stale view snapshots or pollute the cached history prefix.
    let nachricht = schreibe_nachricht(vault, sitzung, &eingabe)?;
    let weiter_block = lern_core::dialog::ist_weiter_block_auftrag(nutzer_text);
    let vorher_antwort = if weiter_block {
        letzte_modellantwort(&s.nachrichten)
    } else {
        String::new()
    };
    let mut formel_referenz = if weiter_block {
        lern_core::dialog::brett_formel_referenz_aus_kontext(
            vault,
            ansicht.as_deref().unwrap_or(system),
        )
    } else {
        String::new()
    };
    if let Some(a) = ansicht {
        eingabe.teile.push(Teil::Text(a));
    }
    if let Some(didaktik) = kontext.didaktik {
        if !system_stabil.contains(assembler::DIDAKTIK_KOPF) {
            eingabe.teile.push(Teil::Text(didaktik.system_regie()));
        }
    }
    s.nachrichten.push(eingabe);

    let mut bitte = Bitte {
        system: system_stabil,
        nachrichten: ordne(s.nachrichten),
        werkzeuge,
        wahl: Wahl::Auto,
    };
    let mut turn_log = TurnLog {
        vault,
        sitzung,
        nachricht,
        modell: anbieter.modell_name(),
        schritte: Vec::new(),
        geschrieben: false,
    };
    let mut gesamt = String::new();
    let mut warnungen = Vec::new();
    let mut kosten_usd = 0.0;
    let mut ergebnis = Ok(Stop::Ende);
    let mut vorher_schreibend_ok = false;

    for runde in 0..MAX_RUNDEN {
        if runde + 1 == MAX_RUNDEN {
            bitte.wahl = Wahl::Keine;
        }
        let pruefe_weiter_block =
            runde == 0 && gesamt.trim().is_empty() && !vorher_antwort.trim().is_empty();
        // Only buffer repetition checks; active didactics must never block live streaming.
        let puffern = pruefe_weiter_block
            || (vorher_schreibend_ok && lern_core::dialog::ist_substantiell(&gesamt));
        let mut runde_text = String::new();
        let mut neu = !gesamt.is_empty();
        let mut stueck = |d: &str| {
            if puffern {
                runde_text.push_str(d);
                return;
            }
            if std::mem::take(&mut neu) {
                gesamt.push_str("\n\n");
                text("\n\n");
            }
            gesamt.push_str(d);
            text(d);
        };
        let antwort = bezahlt_mit_aufwand(
            &anbieter,
            vault,
            ZWECK,
            prompt_version,
            Some(sitzung),
            &bitte,
            Some(aufwand.as_str()),
            &mut stueck,
            &mut warnungen,
        )
        .await;
        drop(stueck);
        let (z, k) = match antwort {
            Ok(a) => a,
            Err(e) => {
                ergebnis = Err(AgentFehler::from(budget_stopp(e)));
                break;
            }
        };
        let stop = z.stop.clone();
        let aufrufe = z.aufrufe.clone();
        let ist_werkzeugrunde = stop == Stop::Werkzeug && !aufrufe.is_empty();
        let roh_text = z.text.clone();
        kosten_usd += k;
        turn_log.schritte.push(z.verbrauch);
        let mut gesagt = gesagt(z);
        let wiederholung_basis = puffern.then_some(if pruefe_weiter_block {
            vorher_antwort.as_str()
        } else {
            gesamt.as_str()
        });
        if let Some(a) = bereinige_antwort(
            &mut gesagt,
            &roh_text,
            &runde_text,
            wiederholung_basis,
            &formel_referenz,
            kontext.didaktik,
            ist_werkzeugrunde,
            vault,
        ) {
            if !gesamt.is_empty() {
                gesamt.push_str("\n\n");
                text("\n\n");
            }
            gesamt.push_str(&a);
            text(&a);
        }
        if !gesagt.teile.is_empty() {
            if let Err(e) = schreibe_nachricht(vault, sitzung, &gesagt) {
                ergebnis = Err(e);
                break;
            }
            bitte.nachrichten.push(gesagt);
        }
        if !ist_werkzeugrunde {
            ergebnis = Ok(stop);
            break;
        }
        let mut teile = Vec::with_capacity(aufrufe.len());
        let mut schreib_fehler = None;
        for a in &aufrufe {
            let e = if a.name == denker::DENKER_WERKZEUG && !registry.hat(denker::DENKER_WERKZEUG) {
                let (e, k) = denker::frage_denker(
                    vault,
                    Some(sitzung),
                    prompt_version,
                    &a.eingabe,
                    denker_modell.as_deref(),
                    &denker_wache,
                    &mut denker_anbieter,
                    &mut warnungen,
                )
                .await;
                kosten_usd += k;
                e
            } else {
                registry.ausfuehren(a)
            };
            let teil = Teil::Ergebnis {
                id: a.id.clone(),
                text: e.text,
                fehler: e.fehler,
            };
            let einzel = Nachricht {
                rolle: Rolle::Nutzer,
                teile: vec![teil.clone()],
                roh: None,
            };
            if let Err(err) = schreibe_nachricht(vault, sitzung, &einzel) {
                schreib_fehler = Some(err);
                break;
            }
            teile.push(teil);
        }
        if let Some(e) = schreib_fehler {
            ergebnis = Err(e);
            break;
        }
        vorher_schreibend_ok = aktualisiere_schreib_stand(&aufrufe, &teile, &mut formel_referenz);
        bitte.nachrichten.push(Nachricht {
            rolle: Rolle::Nutzer,
            teile,
            roh: None,
        });
    }

    turn_log.schreibe(&mut warnungen);
    Ok(AgentAntwort {
        text: gesamt,
        stop: ergebnis?,
        kosten_usd,
        warnungen,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn aufruf(id: &str) -> Nachricht {
        Nachricht {
            rolle: Rolle::Modell,
            teile: vec![Teil::Aufruf(WerkzeugAufruf {
                id: id.into(),
                name: "x".into(),
                eingabe: json!({}),
            })],
            roh: None,
        }
    }

    #[test]
    fn an_empty_slot_is_refused_honestly() {
        let m = Modelle {
            stark: Some("claude-opus-5-5".into()),
            vision: Some(" ".into()),
            ..Modelle::default()
        };
        assert_eq!(m.fuer(Platz::Stark).unwrap(), "claude-opus-5-5");
        assert!(matches!(
            m.fuer(Platz::Guenstig),
            Err(AgentFehler::NichtEingerichtet("günstig"))
        ));
        assert!(m.fuer(Platz::Vision).is_err());
    }

    #[test]
    fn a_second_turn_of_the_same_session_is_refused() {
        let id = Id::new();
        let s = belege(id).unwrap();
        assert!(matches!(belege(id), Err(AgentFehler::LaeuftSchon)));
        assert!(belege(Id::new()).is_ok());
        drop(s);
        assert!(belege(id).is_ok());
    }

    #[test]
    fn arguments_are_mended_in_one_place() {
        let schema = json!({"type": "object", "properties": {
            "punkte": {"type": "array"}, "name": {"type": "string"}}});
        assert_eq!(
            repariere(&json!({"punkte": "[1,2]", "name": "[x]"}), &schema).unwrap(),
            json!({"punkte": [1, 2], "name": "[x]"})
        );
        assert_eq!(
            repariere(&json!("{\"name\": \"a\"}"), &schema).unwrap(),
            json!({"name": "a"})
        );
        assert_eq!(repariere(&Value::Null, &schema).unwrap(), json!({}));
        // Not an array after all: left as it came.
        assert_eq!(
            repariere(&json!({"punkte": "{}"}), &schema).unwrap(),
            json!({"punkte": "{}"})
        );
        assert!(repariere(&json!([1]), &schema).is_none());
        assert!(repariere(&json!("kein json"), &schema).is_none());
    }

    #[test]
    fn the_registry_answers_unknown_tools_and_bad_arguments_with_an_error() {
        let mut r = Registry::neu(Modelle::default());
        let def = |n: &str| WerkzeugDef {
            name: n.into(),
            beschreibung: "b".into(),
            schema: json!({"type": "object"}),
        };
        r.melde(def("a"), |_| Ergebnis::gut("alt"));
        r.melde(def("a"), |e| Ergebnis::gut(e.to_string()));
        assert_eq!(r.werkzeuge().len(), 1);
        let mut call = WerkzeugAufruf {
            id: "1".into(),
            name: "a".into(),
            eingabe: json!({"k": 1}),
        };
        assert_eq!(r.ausfuehren(&call), Ergebnis::gut("{\"k\":1}"));
        call.eingabe = json!(3);
        assert!(r.ausfuehren(&call).fehler);
        call.name = "b".into();
        assert!(r.ausfuehren(&call).fehler);
    }

    #[test]
    fn open_calls_get_a_result_and_user_messages_merge() {
        let n = ordne(vec![
            Nachricht::nutzer("a"),
            aufruf("t1"),
            Nachricht::nutzer("b"),
            Nachricht::nutzer("c"),
            aufruf("t2"),
        ]);
        assert_eq!(n.len(), 5);
        assert_eq!(
            n[2].teile,
            vec![
                Teil::Ergebnis {
                    id: "t1".into(),
                    text: UNTERBROCHEN.into(),
                    fehler: true,
                },
                Teil::Text("b".into()),
                Teil::Text("c".into()),
            ]
        );
        assert!(matches!(&n[4].teile[..], [Teil::Ergebnis { id, .. }] if id == "t2"));
    }

    #[test]
    fn an_empty_model_answer_is_left_out() {
        let leer = |roh| Nachricht {
            rolle: Rolle::Modell,
            teile: Vec::new(),
            roh,
        };
        let n = ordne(vec![
            Nachricht::nutzer("a"),
            leer(Some(json!([]))),
            Nachricht::nutzer("b"),
            leer(None),
        ]);
        assert_eq!(n.len(), 1);
        assert_eq!(
            n[0].teile,
            vec![Teil::Text("a".into()), Teil::Text("b".into())]
        );
    }

    #[test]
    fn an_answered_call_stays_as_it_is() {
        let fertig = Nachricht {
            rolle: Rolle::Nutzer,
            teile: vec![Teil::Ergebnis {
                id: "t1".into(),
                text: "ok".into(),
                fehler: false,
            }],
            roh: None,
        };
        let n = ordne(vec![
            Nachricht::nutzer("a"),
            aufruf("t1"),
            fertig.clone(),
            Nachricht::nutzer("b"),
        ]);
        assert_eq!(n.len(), 3);
        assert_eq!(n[2].teile.len(), 2);
        assert_eq!(n[2].teile[0], fertig.teile[0]);
    }

    #[test]
    fn sequential_tool_results_merge_without_spurious_interrupted() {
        let m = Nachricht {
            rolle: Rolle::Modell,
            teile: vec![
                Teil::Aufruf(WerkzeugAufruf {
                    id: "t1".into(),
                    name: "a".into(),
                    eingabe: json!({}),
                }),
                Teil::Aufruf(WerkzeugAufruf {
                    id: "t2".into(),
                    name: "b".into(),
                    eingabe: json!({}),
                }),
            ],
            roh: None,
        };
        let r1 = Nachricht {
            rolle: Rolle::Nutzer,
            teile: vec![Teil::Ergebnis {
                id: "t1".into(),
                text: "1".into(),
                fehler: false,
            }],
            roh: None,
        };
        let r2 = Nachricht {
            rolle: Rolle::Nutzer,
            teile: vec![Teil::Ergebnis {
                id: "t2".into(),
                text: "2".into(),
                fehler: false,
            }],
            roh: None,
        };
        let n = ordne(vec![Nachricht::nutzer("los"), m, r1, r2]);
        assert_eq!(n.len(), 3);
        assert_eq!(n[2].teile.len(), 2);
        assert!(matches!(&n[2].teile[0], Teil::Ergebnis { id, fehler: false, .. } if id == "t1"));
        assert!(matches!(&n[2].teile[1], Teil::Ergebnis { id, fehler: false, .. } if id == "t2"));
    }

    #[test]
    fn vault_lock_blocks_second_holder_and_releases_on_drop() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let id = Id::new();
        let pfad = v.root().join(".lern").join(format!("agent-{id}.lock"));
        let s = belege_im_vault(&v, id).unwrap();
        assert!(pfad.exists());
        assert!(matches!(
            belege_im_vault(&v, id),
            Err(AgentFehler::LaeuftSchon)
        ));
        // A refused second holder must not remove the active lock file.
        assert!(pfad.exists());
        drop(s);
        #[cfg(unix)]
        assert!(!pfad.exists());
        let s2 = belege_im_vault(&v, id).unwrap();
        assert!(pfad.exists());
        drop(s2);
        #[cfg(unix)]
        assert!(!pfad.exists());
    }

    #[test]
    fn vault_lock_keeps_external_holders_file_when_refused() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let id = Id::new();
        let pfad = v.root().join(".lern").join(format!("agent-{id}.lock"));
        std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
        let externer_halter = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&pfad)
            .unwrap();
        externer_halter.try_lock().unwrap();
        assert!(matches!(
            belege_im_vault(&v, id),
            Err(AgentFehler::LaeuftSchon)
        ));
        // Must leave the external holder's lock file intact.
        assert!(pfad.exists());
        drop(externer_halter);
        let s = belege_im_vault(&v, id).unwrap();
        assert!(pfad.exists());
        drop(s);
        #[cfg(unix)]
        assert!(!pfad.exists());
    }

    #[test]
    fn orphan_tool_results_and_empty_user_messages_are_dropped() {
        let verwaist = Nachricht {
            rolle: Rolle::Nutzer,
            teile: vec![
                Teil::Ergebnis {
                    id: "t_weg".into(),
                    text: "alt".into(),
                    fehler: false,
                },
                Teil::Text("Hallo".into()),
            ],
            roh: None,
        };
        let leer_nutzer = Nachricht {
            rolle: Rolle::Nutzer,
            teile: Vec::new(),
            roh: None,
        };
        let n = ordne(vec![leer_nutzer, verwaist]);
        assert_eq!(n.len(), 1);
        assert_eq!(n[0].teile, vec![Teil::Text("Hallo".into())]);
    }

    #[test]
    fn explicit_null_roh_loads_as_none() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let sitzung = Id::new();
        schreibe(&v, sitzung, "agent_start", json!({"modell": "test"})).unwrap();
        schreibe(
            &v,
            sitzung,
            "agent_nachricht",
            json!({"id": Id::new().to_string(), "rolle": "nutzer", "teile": [{"art": "text", "text": "Hi"}], "roh": null}),
        )
        .unwrap();
        let geladen = lade(&v, sitzung).unwrap();
        assert_eq!(geladen.nachrichten.len(), 1);
        assert_eq!(geladen.nachrichten[0].roh, None);
    }

    /// Minimal valid 1x1 PNG encoded as standard base64.
    const MINI_PNG_B64: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    #[test]
    fn bild_anhaenge_validates_mime_size_count_and_data_url() {
        let ok = bild_anhaenge_pruefen(&[
            BildAnhang {
                medientyp: Some("image/png".into()),
                daten: format!("data:image/png;base64,{MINI_PNG_B64}"),
            },
            BildAnhang {
                medientyp: None,
                daten: MINI_PNG_B64.into(),
            },
        ])
        .unwrap();
        assert_eq!(ok.len(), 2);
        assert_eq!(ok[0].medientyp, "image/png");
        assert_eq!(ok[0].daten, MINI_PNG_B64);
        assert_eq!(ok[1].medientyp, "image/png");

        // Disallowed MIME type is rejected even with valid PNG bytes.
        assert!(bild_anhaenge_pruefen(&[BildAnhang {
            medientyp: Some("image/gif".into()),
            daten: MINI_PNG_B64.into(),
        }])
        .is_err());

        // Too many images (> MAX_BILD_ANHAENGE) are rejected.
        let zu_viele: Vec<BildAnhang> = (0..=MAX_BILD_ANHAENGE)
            .map(|_| BildAnhang {
                medientyp: Some("image/png".into()),
                daten: MINI_PNG_B64.into(),
            })
            .collect();
        assert!(bild_anhaenge_pruefen(&zu_viele).is_err());

        // Oversized base64 string is rejected before decoding.
        let riesig = "A".repeat(lern_core::bruecke::MAX_BILD / 3 * 4 + 2048);
        assert!(bild_anhaenge_pruefen(&[BildAnhang {
            medientyp: Some("image/png".into()),
            daten: riesig,
        }])
        .is_err());

        // Non-image bytes are rejected.
        assert!(bild_anhaenge_pruefen(&[BildAnhang {
            medientyp: Some("image/png".into()),
            daten: "aGVsbG8=".into(),
        }])
        .is_err());
    }

    #[tokio::test]
    async fn zug_mit_bildern_passes_images_to_provider_and_skips_binary_in_log() {
        use std::sync::{Arc, Mutex};

        struct SpyAnbieter {
            gesehen: Arc<Mutex<Vec<Nachricht>>>,
        }

        impl Anbieter for SpyAnbieter {
            fn modell_name(&self) -> &str {
                "test-vision"
            }

            fn antwort_grenze(&self) -> u32 {
                1024
            }

            fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
                100
            }

            async fn sende_bitte(
                &self,
                bitte: &Bitte,
                text: &mut (dyn FnMut(&str) + Send),
            ) -> std::result::Result<lern_core::dialog::Zug, HttpFehler> {
                *self.gesehen.lock().unwrap() = bitte.nachrichten.clone();
                text("Sieht gut aus.");
                Ok(lern_core::dialog::Zug {
                    text: "Sieht gut aus.".into(),
                    aufrufe: Vec::new(),
                    stop: Stop::Ende,
                    verbrauch: Verbrauch::default(),
                    modell: "test-vision".into(),
                    roh: None,
                })
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let modelle = Modelle {
            stark: Some("test-vision".into()),
            ..Modelle::default()
        };
        let sitzung = starte(&v, &modelle).unwrap();
        let mut reg = Registry::neu(modelle);
        let gesehen = Arc::new(Mutex::new(Vec::new()));
        let bilder = bild_anhaenge_pruefen(&[BildAnhang {
            medientyp: Some("image/png".into()),
            daten: MINI_PNG_B64.into(),
        }])
        .unwrap();

        // Empty text + empty images is still rejected.
        let mut leer_out = |_s: &str| {};
        assert!(matches!(
            zug_mit_bildern(
                &v,
                sitzung,
                &mut reg,
                "sys",
                1,
                "   ",
                &[],
                |_| Ok(SpyAnbieter {
                    gesehen: Arc::clone(&gesehen)
                }),
                &mut leer_out,
            )
            .await,
            Err(AgentFehler::LeereEingabe)
        ));

        // Image-only turn succeeds, sends Teil::Bild to the provider, and keeps binary out of the log.
        let mut out = String::new();
        let mut sammle = |s: &str| out.push_str(s);
        let antwort = zug_mit_bildern(
            &v,
            sitzung,
            &mut reg,
            "sys",
            1,
            "",
            &bilder,
            |_| {
                Ok(SpyAnbieter {
                    gesehen: Arc::clone(&gesehen),
                })
            },
            &mut sammle,
        )
        .await
        .unwrap();
        assert_eq!(antwort.text, "Sieht gut aus.");
        let gesendet = gesehen.lock().unwrap();
        assert_eq!(gesendet.len(), 1);
        assert!(gesendet[0].teile.iter().any(|t| matches!(
            t,
            Teil::Bild { medientyp, daten } if medientyp == "image/png" && daten == MINI_PNG_B64
        )));

        // Reloaded session log contains no binary Teil::Bild.
        let geladen = lade(&v, sitzung).unwrap();
        assert!(geladen
            .nachrichten
            .iter()
            .flat_map(|n| n.teile.iter())
            .all(|t| !matches!(t, Teil::Bild { .. })));
    }

    #[tokio::test]
    async fn suppressed_text_with_tool_call_keeps_provider_roh() {
        use std::collections::VecDeque;
        use std::sync::{Arc, Mutex};

        struct SeqAnbieter {
            antworten: Arc<Mutex<VecDeque<lern_core::dialog::Zug>>>,
            gesehen: Arc<Mutex<Vec<Vec<Nachricht>>>>,
        }

        impl Anbieter for SeqAnbieter {
            fn modell_name(&self) -> &str {
                "test-thinking"
            }

            fn antwort_grenze(&self) -> u32 {
                1024
            }

            fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
                100
            }

            async fn sende_bitte(
                &self,
                bitte: &Bitte,
                text: &mut (dyn FnMut(&str) + Send),
            ) -> std::result::Result<lern_core::dialog::Zug, HttpFehler> {
                self.gesehen.lock().unwrap().push(bitte.nachrichten.clone());
                let z = self.antworten.lock().unwrap().pop_front().unwrap();
                if !z.text.is_empty() {
                    text(&z.text);
                }
                Ok(z)
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let modelle = Modelle {
            stark: Some("test-thinking".into()),
            ..Modelle::default()
        };
        let sitzung = starte(&v, &modelle).unwrap();
        let mut reg = Registry::neu(modelle);
        reg.melde(
            WerkzeugDef {
                name: "brett_lege".into(),
                beschreibung: "legt Kacheln".into(),
                schema: json!({"type": "object"}),
            },
            |_| Ergebnis::gut("ok"),
        );
        let vorher = "Der Vernichtungsoperator $a$ senkt den Zustand $|n\\rangle$ ab: $a|n\\rangle = \\sqrt{n}|n-1\\rangle$. Wie wirkt $a$ auf den Grundzustand $|0\\rangle$?";
        let wrap_up = "Das war es: Kommutator, Erzeugen, Vernichten und der Spezialfall $a|0\\rangle = 0$ liegen alle auf dem Brett.";
        let ende = "Weiter geht es mit den Eigenwerten.";
        let roh = json!([{"type": "thinking", "thinking": "check", "signature": "sig-123"}]);
        let antworten = Arc::new(Mutex::new(VecDeque::from(vec![
            lern_core::dialog::Zug {
                text: vorher.into(),
                aufrufe: vec![WerkzeugAufruf {
                    id: "c1".into(),
                    name: "brett_lege".into(),
                    eingabe: json!({"elemente": [{"art": "formel", "formel": "$a|0\\rangle = 0$"}]}),
                }],
                stop: Stop::Werkzeug,
                verbrauch: Verbrauch::default(),
                modell: "test-thinking".into(),
                roh: None,
            },
            lern_core::dialog::Zug {
                text: wrap_up.into(),
                aufrufe: vec![WerkzeugAufruf {
                    id: "c2".into(),
                    name: "brett_lege".into(),
                    eingabe: json!({}),
                }],
                stop: Stop::Werkzeug,
                verbrauch: Verbrauch::default(),
                modell: "test-thinking".into(),
                roh: Some(roh.clone()),
            },
            lern_core::dialog::Zug {
                text: ende.into(),
                aufrufe: Vec::new(),
                stop: Stop::Ende,
                verbrauch: Verbrauch::default(),
                modell: "test-thinking".into(),
                roh: None,
            },
        ])));
        let gesehen = Arc::new(Mutex::new(Vec::new()));
        let mut out = String::new();
        let antwort = zug(
            &v,
            sitzung,
            &mut reg,
            "sys",
            1,
            "Erklär mir die Leiteroperatoren.",
            |_| {
                Ok(SeqAnbieter {
                    antworten: Arc::clone(&antworten),
                    gesehen: Arc::clone(&gesehen),
                })
            },
            &mut |d| out.push_str(d),
        )
        .await
        .unwrap();

        assert_eq!(antwort.text, format!("{vorher}\n\n{ende}"));
        assert_eq!(out, antwort.text);

        let r3 = &gesehen.lock().unwrap()[2];
        let m_c2 = r3
            .iter()
            .find(|n| {
                n.teile
                    .iter()
                    .any(|t| matches!(t, Teil::Aufruf(a) if a.id == "c2"))
            })
            .expect("round 2 tool call sent back in round 3");
        assert!(m_c2.teile.iter().all(|t| !matches!(t, Teil::Text(_))));
        assert_eq!(m_c2.roh.as_ref(), Some(&roh));

        let geladen = lade(&v, sitzung).unwrap();
        let log_c2 = geladen
            .nachrichten
            .iter()
            .find(|n| {
                n.teile
                    .iter()
                    .any(|t| matches!(t, Teil::Aufruf(a) if a.id == "c2"))
            })
            .expect("round 2 tool call persisted in log");
        assert!(log_c2.teile.iter().all(|t| !matches!(t, Teil::Text(_))));
        assert_eq!(log_c2.roh.as_ref(), Some(&roh));
    }

    #[tokio::test]
    async fn didaktik_streams_live_without_retry_and_logs_guardrail_warnings() {
        use lern_core::didaktik_policy::{
            DidaktikState, FormelGate, HilfeStufe, LernProfil, ZugEreignis,
        };
        use std::sync::{Arc, Mutex};

        struct ChunkAnbieter {
            chunks: Vec<String>,
            systeme: Arc<Mutex<Vec<String>>>,
            nutzer: Arc<Mutex<Vec<String>>>,
            live_gesehen: Arc<Mutex<Vec<usize>>>,
            empfangen: Arc<Mutex<Vec<String>>>,
        }

        impl Anbieter for ChunkAnbieter {
            fn modell_name(&self) -> &str {
                "test-didaktik"
            }

            fn antwort_grenze(&self) -> u32 {
                512
            }

            fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
                100
            }

            async fn sende_bitte(
                &self,
                bitte: &Bitte,
                text: &mut (dyn FnMut(&str) + Send),
            ) -> std::result::Result<lern_core::dialog::Zug, HttpFehler> {
                self.systeme.lock().unwrap().push(bitte.system.clone());
                let nutzer_text = bitte
                    .nachrichten
                    .last()
                    .map(|m| {
                        m.teile
                            .iter()
                            .filter_map(|t| match t {
                                Teil::Text(s) => Some(s.as_str()),
                                _ => None,
                            })
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default();
                self.nutzer.lock().unwrap().push(nutzer_text);
                let mut voll = String::new();
                for teil in &self.chunks {
                    text(teil);
                    voll.push_str(teil);
                    self.live_gesehen
                        .lock()
                        .unwrap()
                        .push(self.empfangen.lock().unwrap().len());
                }
                Ok(lern_core::dialog::Zug {
                    text: voll,
                    aufrufe: Vec::new(),
                    stop: Stop::Ende,
                    verbrauch: Verbrauch::default(),
                    modell: "test-didaktik".into(),
                    roh: None,
                })
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let modelle = Modelle {
            stark: Some("test-didaktik".into()),
            ..Modelle::default()
        };
        let sitzung = starte(&v, &modelle).unwrap();
        let mut reg = Registry::neu(modelle);

        let mut state = DidaktikState::neu(
            "Kraft",
            &LernProfil {
                vortest_quote: Some(0.2),
                cortex_beherrschung: Some(0.2),
                ..LernProfil::default()
            },
        );
        state.schritt(&ZugEreignis::default()); // Phase 1, Locked, H2
        assert_eq!(state.formel_gate, FormelGate::Locked);
        assert_eq!(state.max_help_rung, HilfeStufe::H2);

        let systeme = Arc::new(Mutex::new(Vec::new()));
        let nutzer = Arc::new(Mutex::new(Vec::new()));
        let empfangen = Arc::new(Mutex::new(Vec::<String>::new()));
        let live_gesehen = Arc::new(Mutex::new(Vec::<usize>::new()));
        let chunks = vec![
            "Es gilt ".to_string(),
            "$$F = m a$$. ".to_string(),
            "Alles klar?".to_string(),
        ];
        let erwartet = "Es gilt $$F = m a$$. Alles klar?";
        let empfangen_cb = Arc::clone(&empfangen);
        let antwort = zug_mit_kontext(
            &v,
            sitzung,
            &mut reg,
            "Basis-System",
            1,
            "Sag mir die Formel sofort!",
            &[],
            |_| {
                Ok(ChunkAnbieter {
                    chunks: chunks.clone(),
                    systeme: Arc::clone(&systeme),
                    nutzer: Arc::clone(&nutzer),
                    live_gesehen: Arc::clone(&live_gesehen),
                    empfangen: Arc::clone(&empfangen),
                })
            },
            None::<fn(&str) -> std::result::Result<lern_ki_http::Client, HttpFehler>>,
            &ZugKontext {
                didaktik: Some(&state),
                ..ZugKontext::default()
            },
            &mut move |d| empfangen_cb.lock().unwrap().push(d.to_string()),
        )
        .await
        .unwrap();

        // Free-text demand never changed trusted policy state.
        assert_eq!(state.formel_gate, FormelGate::Locked);
        assert_eq!(state.max_help_rung, HilfeStufe::H2);
        // `# Didaktik-Regie` moved onto the user message so cached `system` stays stable.
        let sys_list = systeme.lock().unwrap();
        assert_eq!(sys_list.len(), 1);
        assert!(!sys_list[0].contains(DIDAKTIK_KOPF), "{}", sys_list[0]);
        let nutzer_list = nutzer.lock().unwrap();
        assert_eq!(nutzer_list.len(), 1);
        assert!(nutzer_list[0].contains(DIDAKTIK_KOPF), "{}", nutzer_list[0]);
        assert!(nutzer_list[0].contains("gesperrt"), "{}", nutzer_list[0]);
        // Chunks streamed live without buffering or silent retry.
        assert_eq!(*live_gesehen.lock().unwrap(), vec![1, 2, 3]);
        assert_eq!(*empfangen.lock().unwrap(), chunks);
        assert_eq!(antwort.text, erwartet);
        assert!(antwort.warnungen.is_empty(), "{:?}", antwort.warnungen);
        let log = std::fs::read_to_string(lern_core::applog::pfad(&v)).unwrap();
        assert!(log.contains("Formel trotz gesperrtem Gate"), "{log}");
        assert!(log.contains("Pseudofrage entfernt"), "{log}");

        let geladen = lade(&v, sitzung).unwrap();
        let modell_texte: Vec<&str> = geladen
            .nachrichten
            .iter()
            .filter(|n| n.rolle == Rolle::Modell)
            .flat_map(|n| n.teile.iter())
            .filter_map(|t| match t {
                Teil::Text(s) => Some(s.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(modell_texte, vec!["Es gilt $$F = m a$$."]);
        assert_eq!(turns(&v, sitzung).unwrap()[0].schritte.len(), 1);
    }

    #[tokio::test]
    async fn didaktik_checks_formula_gate_and_cleans_log_in_tool_round_while_streaming_live() {
        use lern_core::didaktik_policy::{DidaktikState, FormelGate, LernProfil, ZugEreignis};
        use std::collections::VecDeque;
        use std::sync::{Arc, Mutex};

        struct RundePlan {
            chunks: Vec<String>,
            aufrufe: Vec<WerkzeugAufruf>,
            stop: Stop,
        }

        struct SeqChunkAnbieter {
            runden: Arc<Mutex<VecDeque<RundePlan>>>,
            aufruf_anzahl: Arc<Mutex<usize>>,
            live_gesehen: Arc<Mutex<Vec<usize>>>,
            empfangen: Arc<Mutex<Vec<String>>>,
        }

        impl Anbieter for SeqChunkAnbieter {
            fn modell_name(&self) -> &str {
                "test-didaktik"
            }

            fn antwort_grenze(&self) -> u32 {
                512
            }

            fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
                100
            }

            async fn sende_bitte(
                &self,
                _bitte: &Bitte,
                text: &mut (dyn FnMut(&str) + Send),
            ) -> std::result::Result<lern_core::dialog::Zug, HttpFehler> {
                *self.aufruf_anzahl.lock().unwrap() += 1;
                let plan = self.runden.lock().unwrap().pop_front().unwrap();
                let mut voll = String::new();
                for teil in &plan.chunks {
                    text(teil);
                    voll.push_str(teil);
                    self.live_gesehen
                        .lock()
                        .unwrap()
                        .push(self.empfangen.lock().unwrap().len());
                }
                Ok(lern_core::dialog::Zug {
                    text: voll,
                    aufrufe: plan.aufrufe,
                    stop: plan.stop,
                    verbrauch: Verbrauch::default(),
                    modell: "test-didaktik".into(),
                    roh: None,
                })
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let modelle = Modelle {
            stark: Some("test-didaktik".into()),
            ..Modelle::default()
        };
        let sitzung = starte(&v, &modelle).unwrap();
        let mut reg = Registry::neu(modelle);
        reg.melde(
            WerkzeugDef {
                name: "notiz_lesen".into(),
                beschreibung: "liest eine Notiz".into(),
                schema: json!({"type": "object"}),
            },
            |_| Ergebnis::gut("ok"),
        );

        let mut state = DidaktikState::neu(
            "Kraft",
            &LernProfil {
                vortest_quote: Some(0.2),
                cortex_beherrschung: Some(0.2),
                ..LernProfil::default()
            },
        );
        state.schritt(&ZugEreignis::default()); // Phase 1, Locked
        assert_eq!(state.formel_gate, FormelGate::Locked);

        let runden = Arc::new(Mutex::new(VecDeque::from(vec![
            RundePlan {
                chunks: vec![
                    "Es gilt ".to_string(),
                    "$$F = m a$$. ".to_string(),
                    "Alles klar?".to_string(),
                ],
                aufrufe: vec![WerkzeugAufruf {
                    id: "c1".into(),
                    name: "notiz_lesen".into(),
                    eingabe: json!({}),
                }],
                stop: Stop::Werkzeug,
            },
            RundePlan {
                chunks: vec!["Was passiert bei doppelter Masse?".to_string()],
                aufrufe: Vec::new(),
                stop: Stop::Ende,
            },
        ])));
        let aufruf_anzahl = Arc::new(Mutex::new(0));
        let empfangen = Arc::new(Mutex::new(Vec::<String>::new()));
        let live_gesehen = Arc::new(Mutex::new(Vec::<usize>::new()));
        let empfangen_cb = Arc::clone(&empfangen);

        let antwort = zug_mit_kontext(
            &v,
            sitzung,
            &mut reg,
            "Basis-System",
            1,
            "Erklär mir Kraft!",
            &[],
            |_| {
                Ok(SeqChunkAnbieter {
                    runden: Arc::clone(&runden),
                    aufruf_anzahl: Arc::clone(&aufruf_anzahl),
                    live_gesehen: Arc::clone(&live_gesehen),
                    empfangen: Arc::clone(&empfangen),
                })
            },
            None::<fn(&str) -> std::result::Result<lern_ki_http::Client, HttpFehler>>,
            &ZugKontext {
                didaktik: Some(&state),
                ..ZugKontext::default()
            },
            &mut move |d| empfangen_cb.lock().unwrap().push(d.to_string()),
        )
        .await
        .unwrap();

        // Exactly 1 model call per round (tool round + final round), no silent retry.
        assert_eq!(*aufruf_anzahl.lock().unwrap(), 2);
        assert_eq!(turns(&v, sitzung).unwrap()[0].schritte.len(), 2);
        // Chunks streamed live in both rounds (separator "\n\n" precedes round 2).
        assert_eq!(*live_gesehen.lock().unwrap(), vec![1, 2, 3, 5]);
        assert_eq!(
            *empfangen.lock().unwrap(),
            vec![
                "Es gilt ",
                "$$F = m a$$. ",
                "Alles klar?",
                "\n\n",
                "Was passiert bei doppelter Masse?",
            ]
        );
        // Formula gate and pseudo-question warnings were recorded even for the tool round.
        assert!(antwort.warnungen.is_empty(), "{:?}", antwort.warnungen);
        let log = std::fs::read_to_string(lern_core::applog::pfad(&v)).unwrap();
        assert!(log.contains("Formel trotz gesperrtem Gate"), "{log}");
        assert!(log.contains("Pseudofrage entfernt"), "{log}");

        // Session log stores the cleaned text without the pseudo-question, keeping the tool call.
        let geladen = lade(&v, sitzung).unwrap();
        let modell_texte: Vec<&str> = geladen
            .nachrichten
            .iter()
            .filter(|n| n.rolle == Rolle::Modell)
            .flat_map(|n| n.teile.iter())
            .filter_map(|t| match t {
                Teil::Text(s) => Some(s.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(
            modell_texte,
            vec!["Es gilt $$F = m a$$.", "Was passiert bei doppelter Masse?"]
        );
        assert!(geladen.nachrichten.iter().any(|n| n
            .teile
            .iter()
            .any(|t| matches!(t, Teil::Aufruf(a) if a.id == "c1"))));
    }

    #[tokio::test]
    async fn didaktik_buffered_turn_emits_cleaned_text_not_raw_and_drops_empty() {
        use lern_core::dialog::WEITER_BLOCK_AUFTRAG;
        use lern_core::didaktik_policy::{DidaktikState, FormelGate, LernProfil, ZugEreignis};
        use std::sync::{Arc, Mutex};

        struct EinmalAnbieter {
            chunks: Vec<String>,
        }

        impl Anbieter for EinmalAnbieter {
            fn modell_name(&self) -> &str {
                "test-didaktik"
            }

            fn antwort_grenze(&self) -> u32 {
                512
            }

            fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
                100
            }

            async fn sende_bitte(
                &self,
                _bitte: &Bitte,
                text: &mut (dyn FnMut(&str) + Send),
            ) -> std::result::Result<lern_core::dialog::Zug, HttpFehler> {
                let mut voll = String::new();
                for teil in &self.chunks {
                    text(teil);
                    voll.push_str(teil);
                }
                Ok(lern_core::dialog::Zug {
                    text: voll,
                    aufrufe: Vec::new(),
                    stop: Stop::Ende,
                    verbrauch: Verbrauch::default(),
                    modell: "test-didaktik".into(),
                    roh: None,
                })
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let modelle = Modelle {
            stark: Some("test-didaktik".into()),
            ..Modelle::default()
        };
        let sitzung = starte(&v, &modelle).unwrap();
        // Seed a prior assistant answer so `WEITER_BLOCK_AUFTRAG` triggers buffering.
        schreibe_nachricht(&v, sitzung, &Nachricht::nutzer("Starte mit Kraft.")).unwrap();
        schreibe_nachricht(
            &v,
            sitzung,
            &Nachricht::modell("Ein Körper ändert seinen Bewegungszustand durch eine Kraft."),
        )
        .unwrap();

        let mut state = DidaktikState::neu(
            "Kraft",
            &LernProfil {
                vortest_quote: Some(0.2),
                cortex_beherrschung: Some(0.2),
                ..LernProfil::default()
            },
        );
        state.schritt(&ZugEreignis::default()); // Phase 1, Locked
        assert_eq!(state.formel_gate, FormelGate::Locked);

        let mut reg = Registry::neu(modelle);
        let empfangen = Arc::new(Mutex::new(Vec::<String>::new()));
        let empfangen_cb = Arc::clone(&empfangen);
        let antwort = zug_mit_kontext(
            &v,
            sitzung,
            &mut reg,
            "Basis-System",
            1,
            WEITER_BLOCK_AUFTRAG,
            &[],
            |_| {
                Ok(EinmalAnbieter {
                    chunks: vec!["Es gilt $$F = m a$$. ".into(), "Alles klar?".into()],
                })
            },
            None::<fn(&str) -> std::result::Result<lern_ki_http::Client, HttpFehler>>,
            &ZugKontext {
                didaktik: Some(&state),
                ..ZugKontext::default()
            },
            &mut move |d| empfangen_cb.lock().unwrap().push(d.to_string()),
        )
        .await
        .unwrap();

        // Buffered output and returned text must carry the cleaned text, not the raw pseudo-question.
        assert_eq!(antwort.text, "Es gilt $$F = m a$$.");
        assert_eq!(*empfangen.lock().unwrap(), vec!["Es gilt $$F = m a$$."]);
        let log = std::fs::read_to_string(lern_core::applog::pfad(&v)).unwrap();
        assert!(log.contains("Formel trotz gesperrtem Gate"), "{log}");
        assert!(log.contains("Pseudofrage entfernt"), "{log}");

        // Session log matches emitted text.
        let geladen = lade(&v, sitzung).unwrap();
        let letzte_modell = geladen
            .nachrichten
            .iter()
            .rev()
            .find(|n| n.rolle == Rolle::Modell)
            .unwrap();
        assert_eq!(
            letzte_modell.teile,
            vec![Teil::Text("Es gilt $$F = m a$$.".into())]
        );

        // Edge case: when cleaning leaves an empty string, buffered output becomes `None`.
        let mut nur_pseudo = Nachricht::modell("Alles klar?");
        let ausgabe = bereinige_antwort(
            &mut nur_pseudo,
            "Alles klar?",
            "Alles klar?",
            Some("Vorherige Antwort ohne Überschneidung."),
            "",
            Some(&state),
            false,
            &v,
        );
        assert_eq!(ausgabe, None);
        assert!(nur_pseudo.teile.is_empty());
    }

    #[test]
    fn agent_error_codes_and_localized_messages() {
        let faelle = vec![
            AgentFehler::NichtEingerichtet("günstig"),
            AgentFehler::LeereEingabe,
            AgentFehler::LaeuftSchon,
            AgentFehler::Unbekannt,
            AgentFehler::Ki(ki::KiFehler::KeinGeraet),
            AgentFehler::Kern(lern_core::Error::EmptyFeedback),
            AgentFehler::Tutor(TutorFehler::Beschaeftigt),
            AgentFehler::Http(HttpFehler::Unberechtigt),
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
            let en = f.meldung("en");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        assert_eq!(
            AgentFehler::NichtEingerichtet("günstig").meldung("en"),
            "Models not configured: no model selected for slot \"fast\"."
        );
    }
}
