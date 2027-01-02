//! Connections of the tutor (`docs/format/verbindungen.md`): the ways to a model on this device,
//! and which one each tutor takes. Lives in the app's data folder, never in the vault: what works on
//! one device (a logged-in `claude`, a key in its keychain) is not there on another. Keys stay in
//! the keychain; a connection only names its entry.

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::atomic::write_json;
use crate::error::io;

pub mod modellcache;

pub const DATEI: &str = "verbindungen.json";
pub const SCHEMA: &str = "verbindungen/1";
pub const ART_API: &str = "anthropic-api";
pub const ART_OPENAI_API: &str = "openai-api";
pub const ART_OPENAI_ABO: &str = "openai-abo";
pub const ART_GOOGLE_API: &str = "google-api";
pub const ART_OPENROUTER: &str = "openrouter";
pub const ART_ABO: &str = "claude-abo";
/// Ear and voice (ElevenLabs Scribe and voice), never a brain: no tutor may name it.
pub const ART_ELEVENLABS: &str = "elevenlabs";
/// The learner's own model server (Ollama, LM Studio, vLLM …) behind an OpenAI-compatible API.
pub const ART_EIGENER_SERVER: &str = "eigener-server";
/// The keychain entry the rest of the app (corrections, generated exams, …) reads as well.
pub const STANDARD_KONTO: &str = "anthropic-api-key";
pub const OPENAI_KONTO: &str = "openai-api-key";
pub const GOOGLE_KONTO: &str = "google-api-key";
pub const OPENROUTER_KONTO: &str = "openrouter-api-key";
pub const ELEVENLABS_KONTO: &str = "elevenlabs-api-key";
pub const EIGENER_SERVER_KONTO: &str = "eigener-server-key";
/// Shared OAuth token entry in the system keychain for all ChatGPT subscription connections.
pub const OPENAI_ABO_KONTO: &str = "openai-abo-token";

const OPENROUTER_MODELL_FEHLER: &str = "Ungültige OpenRouter-Modell-ID. Bitte im Format provider/model angeben (z. B. anthropic/claude-sonnet-4).";
const OPUS: &str = "claude-opus-5-5";
const SONNET: &str = "claude-sonnet-5-5";

pub const OHNE_VERBINDUNG: &str =
    "Für diesen Tutor ist keine Verbindung eingestellt. Wähle eine unter Einstellungen › Verbindungen.";

/// Missing in the file (written by hand or by a later version): what a fresh device gets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Modelle {
    pub normal: String,
    pub schnell: String,
    /// Optional explicit allow-list of models (OpenRouter: restricts pickers to these IDs).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub auswahl: Vec<String>,
    /// A purpose of a later version (e.g. `sprache`) survives a write by this one.
    #[serde(flatten)]
    pub rest: BTreeMap<String, Value>,
}

impl Default for Modelle {
    fn default() -> Self {
        Modelle {
            normal: OPUS.into(),
            schnell: SONNET.into(),
            auswahl: Vec::new(),
            rest: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Verbindung {
    pub id: String,
    pub name: String,
    pub art: String,
    #[serde(default)]
    pub modelle: Modelle,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schluessel: Option<String>,
    /// Fields of a later version (a budget, a URL) survive a write by this one.
    #[serde(flatten)]
    pub rest: BTreeMap<String, Value>,
}

impl Verbindung {
    /// Whether calls on this connection cost money per call (API keys), as opposed to flat-rate
    /// subscriptions (`claude-abo`, `openai-abo`) and the learner's own server.
    pub fn kostet(&self) -> bool {
        !matches!(
            self.art.as_str(),
            ART_ABO | ART_OPENAI_ABO | ART_EIGENER_SERVER
        )
    }

    pub fn ist_eigener_server(&self) -> bool {
        self.art == ART_EIGENER_SERVER
    }

    /// Address of the own model server (`adresse`); empty for every other kind.
    pub fn adresse(&self) -> &str {
        self.rest
            .get("adresse")
            .and_then(Value::as_str)
            .unwrap_or("")
    }

    /// Whether `modell` may be picked on this connection: the own server and OpenRouter keep their
    /// list themselves, all others offer `modelle`, the list of their kind.
    fn kennt_modell(&self, modell: &str, modelle: &[&str]) -> bool {
        match self.art.as_str() {
            ART_OPENROUTER => openrouter_modell_gueltig(modell),
            ART_EIGENER_SERVER => {
                eigenes_modell_gueltig(modell)
                    && (self.modelle.auswahl.iter().any(|m| m == modell)
                        || [&self.modelle.normal, &self.modelle.schnell]
                            .iter()
                            .any(|m| *m == modell))
            }
            _ => modelle.contains(&modell),
        }
    }

    /// Effective OpenRouter model list: explicit `modelle.auswahl` (when set) plus active
    /// `normal`/`schnell`, deduplicated in order so unlisted presets stay excluded.
    pub fn openrouter_modelle(&self) -> Vec<String> {
        let mut out = Vec::new();
        let mut push = |id: &str| {
            let id = id.trim();
            if openrouter_modell_gueltig(id) && !out.iter().any(|x: &String| x == id) {
                out.push(id.to_string());
            }
        };
        for id in &self.modelle.auswahl {
            push(id);
        }
        push(&self.modelle.normal);
        push(&self.modelle.schnell);
        out
    }
}

/// Ordered fallback list and cost-protection settings for automatic connection failover (KF2389, #3035).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Fallback {
    /// Whether automatic fallback to other connections on error or limit is enabled.
    /// Defaults to `true` for backwards compatibility with existing configurations.
    pub aktiv: bool,
    /// Explicit ordered list of connection IDs to try as fallbacks.
    /// Empty means: follow the order of `verbindungen`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reihenfolge: Vec<String>,
    /// Whether automatic fallback may switch to paid per-call API connections.
    /// Defaults to `false` (conservative cost protection).
    #[serde(default)]
    pub kostenpflichtig_erlauben: bool,
    /// Optional daily spending cap in USD for paid API fallback.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tages_usd: Option<f64>,
    /// Optional monthly spending cap in USD for paid API fallback.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_monats_usd: Option<f64>,
    /// Fields of a later version survive a write by this one.
    #[serde(flatten)]
    pub rest: BTreeMap<String, Value>,
}

impl Default for Fallback {
    fn default() -> Self {
        Self {
            aktiv: true,
            reihenfolge: Vec::new(),
            kostenpflichtig_erlauben: false,
            max_tages_usd: None,
            max_monats_usd: None,
            rest: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Tutoren {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frei: Option<String>,
    /// Connection for preparing lessons and exercises (0.8, S2). Missing: the same as `frei`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vorbereiten: Option<String>,
    /// Missing: the same as `frei`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gefuehrt: Option<String>,
    /// How hard the free tutor thinks, on every connection (0.7, K8). Missing: the app's default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frei_aufwand: Option<String>,
    /// How hard preparation (lessons, exercises, corrections) thinks (0.8.22, VB1).
    /// Missing: the app's default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vorbereiten_aufwand: Option<String>,
    /// A tutor of a later version keeps its connection.
    #[serde(flatten)]
    pub rest: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Verbindungen {
    pub schema: String,
    pub verbindungen: Vec<Verbindung>,
    #[serde(default)]
    pub tutoren: Tutoren,
    #[serde(default)]
    pub fallback: Fallback,
    /// Toggle for the Gemini Decision-Model Router before the Live-Assembler (#2636).
    /// `None` defaults to enabled whenever a Gemini API key is configured.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision_router: Option<bool>,
    #[serde(flatten)]
    pub rest: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tutor {
    Frei,
    Vorbereiten,
    Gefuehrt,
}

/// What held before connections: the old settings of this device, as the window kept them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct Alt {
    /// The free tutor ran on the subscription.
    pub abo: bool,
    /// `opus` or `sonnet`, the CLI alias of the subscription engine.
    pub abo_modell: Option<String>,
    /// The default model of guided sessions.
    pub gefuehrt_modell: Option<String>,
}

fn verbindung(id: &str, name: &str, art: &str, normal: &str, schnell: &str) -> Verbindung {
    Verbindung {
        id: id.into(),
        name: name.into(),
        art: art.into(),
        modelle: Modelle {
            normal: normal.into(),
            schnell: schnell.into(),
            auswahl: Vec::new(),
            rest: BTreeMap::new(),
        },
        schluessel: (art == ART_API).then(|| STANDARD_KONTO.to_string()),
        rest: BTreeMap::new(),
    }
}

/// Whether connections of `art` can answer as a brain: kinds with a built-in model list, and the
/// own server, whose models are only known per connection.
pub fn ist_gehirn(art: &str, modelle: &[&str]) -> bool {
    !modelle.is_empty() || art == ART_EIGENER_SERVER
}

impl Verbindungen {
    /// The settings as they were, as connections. `mit_abo`: the app has the subscription engine.
    /// Nothing that held is lost: the key stays where it was, each tutor keeps its way.
    pub fn aus_alt(alt: &Alt, mit_abo: bool) -> Self {
        let schnell = alt
            .gefuehrt_modell
            .as_deref()
            .filter(|m| !m.is_empty() && *m != OPUS)
            .unwrap_or(SONNET);
        let mut verbindungen = vec![verbindung("api", "API-Schlüssel", ART_API, OPUS, schnell)];
        let mut tutoren = Tutoren {
            frei: Some("api".into()),
            ..Tutoren::default()
        };
        if mit_abo {
            let normal = match alt.abo_modell.as_deref() {
                Some("sonnet") => SONNET,
                _ => OPUS,
            };
            verbindungen.push(verbindung("abo", "Claude-Abo", ART_ABO, normal, SONNET));
            if alt.abo {
                // The guided tutor always ran on the key.
                tutoren = Tutoren {
                    frei: Some("abo".into()),
                    gefuehrt: Some("api".into()),
                    ..Tutoren::default()
                };
            }
        }
        Verbindungen {
            schema: SCHEMA.into(),
            verbindungen,
            tutoren,
            fallback: Fallback::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        }
    }

    /// Whether the Gemini Decision-Model Router is enabled by settings (default: on).
    pub fn decision_router_erlaubt(&self) -> bool {
        self.decision_router.unwrap_or(true)
    }

    /// All configured Google Gemini API connections in file order.
    pub fn google_api_verbindungen(&self) -> impl Iterator<Item = &Verbindung> {
        self.verbindungen.iter().filter(|v| v.art == ART_GOOGLE_API)
    }

    /// First configured Google Gemini API connection, if any.
    pub fn google_api_verbindung(&self) -> Option<&Verbindung> {
        self.google_api_verbindungen().next()
    }

    /// All configured OpenRouter connections in file order.
    pub fn openrouter_verbindungen(&self) -> impl Iterator<Item = &Verbindung> {
        self.verbindungen.iter().filter(|v| v.art == ART_OPENROUTER)
    }

    /// `None` when there is no file yet. A file this version cannot read is
    /// [`Error::Json`](crate::Error::Json) or, with another schema, [`Error::Rejected`](crate::Error::Rejected);
    /// [`zur_seite`] is the way back from both.
    pub fn lade(ordner: &Path) -> crate::Result<Option<Self>> {
        let pfad = ordner.join(DATEI);
        let text = match std::fs::read_to_string(&pfad) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(io(&pfad)(e)),
        };
        let v: Self = serde_json::from_str(&text)?;
        if v.schema != SCHEMA {
            return Err(crate::Error::Rejected(format!(
                "{DATEI} hat das Schema „{}“, diese App kennt nur „{SCHEMA}“.",
                v.schema
            )));
        }
        Ok(Some(v))
    }

    pub fn speichere(&self, ordner: &Path) -> crate::Result<()> {
        std::fs::create_dir_all(ordner).map_err(io(ordner))?;
        // Through a Value so the keys come out sorted (FORMAT.md rule 8).
        let wert = serde_json::to_value(self)?;
        write_json(&ordner.join(DATEI), &wert)
    }

    /// Whether what came from the window may be stored. `arten`: the kinds this app can run, each
    /// with its models. A connection of an unknown kind stays as it is, it may come from a later
    /// version; only the tutors cannot take it.
    pub fn pruefe(&self, arten: &[(&str, &[&str])]) -> Result<(), String> {
        let mut ids = std::collections::BTreeSet::new();
        for v in &self.verbindungen {
            if v.id.is_empty() || !v.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                return Err("Eine Verbindung hat keine gültige ID.".into());
            }
            if !ids.insert(v.id.as_str()) {
                return Err("Zwei Verbindungen haben dieselbe ID.".into());
            }
            if v.name.trim().is_empty() {
                return Err("Eine Verbindung braucht einen Namen.".into());
            }
            if let Some((_, modelle)) = arten.iter().find(|(a, _)| *a == v.art) {
                if v.art == ART_OPENROUTER {
                    if !openrouter_modell_gueltig(&v.modelle.normal)
                        || !openrouter_modell_gueltig(&v.modelle.schnell)
                        || v.modelle
                            .auswahl
                            .iter()
                            .any(|m| !openrouter_modell_gueltig(m))
                    {
                        return Err(format!("„{}“: {OPENROUTER_MODELL_FEHLER}", v.name));
                    }
                } else if v.ist_eigener_server() {
                    if ![&v.modelle.normal, &v.modelle.schnell]
                        .into_iter()
                        .chain(&v.modelle.auswahl)
                        .all(|m| eigenes_modell_gueltig(m))
                    {
                        return Err(format!("„{}“: Prüfe zuerst die Verbindung und wähle ein Modell deines Servers.", v.name));
                    }
                } else if !modelle.is_empty()
                    && ![&v.modelle.normal, &v.modelle.schnell]
                        .iter()
                        .all(|m| modelle.contains(&m.as_str()))
                {
                    return Err(format!(
                        "„{}“: Dieses Modell gibt es für diese Verbindung nicht.",
                        v.name
                    ));
                }
            }
            let schluessel_ok = match (v.art.as_str(), v.schluessel.as_deref()) {
                (ART_API, Some(k)) => k == STANDARD_KONTO || k == konto_fuer(&v.id),
                (ART_OPENAI_API, Some(k)) => k == openai_konto_fuer(&v.id),
                (ART_GOOGLE_API, Some(k)) => k == google_konto_fuer(&v.id),
                (ART_OPENROUTER, Some(k)) => k == openrouter_konto_fuer(&v.id),
                (ART_ELEVENLABS, Some(k)) => k == elevenlabs_konto_fuer(&v.id),
                (
                    ART_API | ART_OPENAI_API | ART_GOOGLE_API | ART_OPENROUTER | ART_ELEVENLABS,
                    None,
                ) => false,
                // The key is optional there; a server at home often has none.
                (ART_EIGENER_SERVER, k) => k.is_none_or(|k| k == eigener_server_konto_fuer(&v.id)),
                (ART_ABO | ART_OPENAI_ABO, None) => true,
                (ART_ABO | ART_OPENAI_ABO, Some(_)) => false,
                // Unknown kinds from a later version keep whatever keychain entry they carry.
                (_, _) => true,
            };
            if !schluessel_ok {
                return Err(format!(
                    "„{}“: Der Eintrag im Schlüsselbund passt nicht.",
                    v.name
                ));
            }
        }
        for t in [
            &self.tutoren.frei,
            &self.tutoren.vorbereiten,
            &self.tutoren.gefuehrt,
        ]
        .into_iter()
        .flatten()
        {
            let v = self.verbindungen.iter().find(|v| &v.id == t);
            if !v.is_some_and(|v| arten.iter().any(|(a, m)| *a == v.art && ist_gehirn(a, m))) {
                return Err("Ein Tutor nennt eine Verbindung, die es nicht gibt.".into());
            }
        }
        let mut gesehen = std::collections::BTreeSet::new();
        for id in &self.fallback.reihenfolge {
            if !gesehen.insert(id.as_str()) {
                return Err("Die Fallback-Reihenfolge enthält eine Verbindung doppelt.".into());
            }
            if !self.verbindungen.iter().any(|v| &v.id == id) {
                return Err(
                    "Die Fallback-Reihenfolge nennt eine Verbindung, die es nicht gibt.".into(),
                );
            }
        }
        for limit in [self.fallback.max_tages_usd, self.fallback.max_monats_usd]
            .into_iter()
            .flatten()
        {
            if !limit.is_finite() || limit < 0.0 {
                return Err("Das Kostenlimit für den Fallback muss mindestens 0 sein.".into());
            }
        }
        Ok(())
    }

    /// The connection a tutor takes, or one calm sentence why there is none.
    pub fn fuer(&self, tutor: Tutor) -> Result<&Verbindung, String> {
        let id = match tutor {
            Tutor::Frei => self.tutoren.frei.as_ref(),
            Tutor::Vorbereiten => self
                .tutoren
                .vorbereiten
                .as_ref()
                .or(self.tutoren.frei.as_ref()),
            Tutor::Gefuehrt => self
                .tutoren
                .gefuehrt
                .as_ref()
                .or(self.tutoren.frei.as_ref()),
        };
        id.and_then(|id| self.verbindungen.iter().find(|v| &v.id == id))
            .ok_or_else(|| OHNE_VERBINDUNG.to_string())
    }

    /// An own server goes only after every tutor on it has another connection. An empty place would
    /// fall back to `frei` or the standard key, and its work would move to a provider unasked.
    /// Without another brain (`arten` as in [`Self::pruefe`]) there is nowhere to move, so it may go.
    pub fn pruefe_loeschen(
        &self,
        nachher: &Verbindungen,
        arten: &[(&str, &[&str])],
    ) -> Result<(), String> {
        if !nachher
            .verbindungen
            .iter()
            .any(|v| arten.iter().any(|(a, m)| *a == v.art && ist_gehirn(a, m)))
        {
            return Ok(());
        }
        for v in self.verbindungen.iter().filter(|v| v.ist_eigener_server()) {
            if nachher
                .verbindungen
                .iter()
                .any(|n| n.id == v.id && n.ist_eigener_server())
            {
                continue;
            }
            let nutzt = |t| self.fuer(t).is_ok_and(|x| x.id == v.id);
            let wo = match (
                nutzt(Tutor::Frei),
                nutzt(Tutor::Vorbereiten),
                nutzt(Tutor::Gefuehrt),
            ) {
                (false, false, false) => continue,
                (true, false, false) => "den freien Tutor",
                (false, true, false) => "die Vorbereitung",
                (false, false, true) => "den geführten Tutor",
                (true, true, false) => "den freien Tutor und die Vorbereitung",
                (true, false, true) => "den freien und den geführten Tutor",
                (false, true, true) => "die Vorbereitung und den geführten Tutor",
                (true, true, true) => "den freien Tutor, die Vorbereitung und den geführten Tutor",
            };
            return Err(format!("„{}“ ist noch gewählt für {wo}. Wähle dort zuerst eine andere Verbindung, dann kannst du sie löschen.", v.name));
        }
        Ok(())
    }

    /// Connection for standard app tasks (corrections, generated exams, sheets, lesson panel):
    /// uses [`Self::fuer`] first so a single-key setup (e.g. OpenRouter alone) covers every role,
    /// and falls back to a legacy [`STANDARD_KONTO`] connection if the tutor slot is unset.
    pub fn fuer_oder_standard(&self, tutor: Tutor) -> Result<&Verbindung, String> {
        self.fuer(tutor).or_else(|_| {
            self.verbindungen
                .iter()
                .find(|v| v.schluessel.as_deref() == Some(STANDARD_KONTO))
                .ok_or_else(|| OHNE_VERBINDUNG.to_string())
        })
    }

    fn pruefe_gehirn_modell<'a>(
        &'a mut self,
        id: &str,
        modell: &str,
        arten: &[(&str, &[&str])],
    ) -> Result<&'a mut Verbindung, String> {
        let v = self
            .verbindungen
            .iter_mut()
            .find(|v| v.id == id)
            .ok_or("Diese Verbindung gibt es nicht.")?;
        let modelle = arten
            .iter()
            .find(|(a, _)| *a == v.art)
            .filter(|(a, m)| ist_gehirn(a, m))
            .map(|(_, m)| *m)
            .ok_or("Mit dieser Verbindung kann der Tutor nicht antworten.")?;
        if !v.kennt_modell(modell, modelle) {
            return Err(match v.art.as_str() {
                ART_OPENROUTER => OPENROUTER_MODELL_FEHLER,
                _ => "Dieses Modell gibt es für diese Verbindung nicht.",
            }
            .into());
        }
        Ok(v)
    }

    /// The conversation choice of the tutor window (0.7, K8; split in 0.8, S2): a connection, one
    /// of its models as `schnell` (conversation), and the effort. `arten` as in [`Self::pruefe`],
    /// so a kind that is no brain (ElevenLabs) or that this build cannot run is refused. A guided
    /// or preparation tutor that followed `frei` keeps the connection it ran on.
    pub fn waehle_frei(
        &mut self,
        id: &str,
        modell: &str,
        aufwand: &str,
        arten: &[(&str, &[&str])],
        aufwaende: &[&str],
    ) -> Result<(), String> {
        if !aufwaende.contains(&aufwand) {
            return Err("Diese Denkstufe gibt es nicht.".into());
        }
        let v = self.pruefe_gehirn_modell(id, modell, arten)?;
        if v.art == ART_OPENROUTER {
            v.modelle.auswahl = v.openrouter_modelle();
        }
        v.modelle.schnell = modell.into();
        if self.tutoren.gefuehrt.is_none() {
            self.tutoren.gefuehrt.clone_from(&self.tutoren.frei);
        }
        if self.tutoren.vorbereiten.is_none() {
            self.tutoren.vorbereiten.clone_from(&self.tutoren.frei);
        }
        self.tutoren.frei = Some(id.into());
        self.tutoren.frei_aufwand = Some(aufwand.into());
        Ok(())
    }

    /// The preparation choice of the tutor window (0.8, S2): a connection, one of its models as
    /// `normal` (strong), and its own effort (`vorbereiten_aufwand`, 0.8.18). Independent of the
    /// conversation model and effort, on the same or another connection.
    pub fn waehle_vorbereiten(
        &mut self,
        id: &str,
        modell: &str,
        aufwand: &str,
        arten: &[(&str, &[&str])],
        aufwaende: &[&str],
    ) -> Result<(), String> {
        if !aufwaende.contains(&aufwand) {
            return Err("Diese Denkstufe gibt es nicht.".into());
        }
        let v = self.pruefe_gehirn_modell(id, modell, arten)?;
        if v.art == ART_OPENROUTER {
            v.modelle.auswahl = v.openrouter_modelle();
        }
        v.modelle.normal = modell.into();
        self.tutoren.vorbereiten = Some(id.into());
        self.tutoren.vorbereiten_aufwand = Some(aufwand.into());
        Ok(())
    }
}

/// Moves an unreadable file aside as `verbindungen.kaputt-<datum>.json` (`-2`, `-3`, … if that is
/// taken), so a new one can be written and nothing is lost. Returns the new file name.
pub fn zur_seite(ordner: &Path, datum: chrono::NaiveDate) -> crate::Result<String> {
    let von = ordner.join(DATEI);
    let mut n = 1;
    loop {
        let name = match n {
            1 => format!("verbindungen.kaputt-{datum}.json"),
            _ => format!("verbindungen.kaputt-{datum}-{n}.json"),
        };
        let nach = ordner.join(&name);
        if !nach.exists() {
            crate::atomic::rename(&von, &nach)?;
            return Ok(name);
        }
        n += 1;
    }
}

/// The keychain entry of a new connection with a key of its own.
pub fn konto_fuer(id: &str) -> String {
    format!("{STANDARD_KONTO}-{id}")
}

/// The keychain entry of an OpenAI API connection, kept separate from Anthropic keys.
pub fn openai_konto_fuer(id: &str) -> String {
    format!("{OPENAI_KONTO}-{id}")
}

/// The keychain entry of a Gemini API connection, kept separate from other keys.
pub fn google_konto_fuer(id: &str) -> String {
    format!("{GOOGLE_KONTO}-{id}")
}

/// The keychain entry of an OpenRouter API connection, kept separate from other keys.
pub fn openrouter_konto_fuer(id: &str) -> String {
    format!("{OPENROUTER_KONTO}-{id}")
}

/// Whether a free-form OpenRouter model ID is syntactically valid (e.g. `anthropic/claude-sonnet-4`).
pub fn openrouter_modell_gueltig(modell: &str) -> bool {
    !modell.is_empty()
        && modell.len() <= 128
        && modell.contains('/')
        && !modell.starts_with('/')
        && !modell.ends_with('/')
        && !modell.contains("//")
        && modell
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_' | b'.' | b':'))
}

/// The keychain entry of an own model server, kept separate from the providers' keys.
pub fn eigener_server_konto_fuer(id: &str) -> String {
    format!("{EIGENER_SERVER_KONTO}-{id}")
}

/// A model ID as an own server names it. Free-form (`llama3.2:3b`, `hf.co/x/y:Q4`, a file path):
/// it only ever goes back to that server, in a JSON body.
pub fn eigenes_modell_gueltig(modell: &str) -> bool {
    !modell.trim().is_empty() && modell.len() <= 256 && !modell.chars().any(char::is_control)
}

/// The keychain entry of an ElevenLabs connection, kept separate from the brains' keys.
pub fn elevenlabs_konto_fuer(id: &str) -> String {
    format!("{ELEVENLABS_KONTO}-{id}")
}

#[cfg(test)]
mod tests {
    use super::*;

    const ARTEN: &[(&str, &[&str])] = &[(ART_API, &[OPUS, SONNET]), (ART_ABO, &[OPUS, SONNET])];

    const AUFWAENDE: &[&str] = &["low", "medium", "high"];

    fn mit_stimme() -> Verbindungen {
        let mut v = Verbindungen::aus_alt(&Alt::default(), true);
        v.verbindungen.push(Verbindung {
            id: "stimme".into(),
            name: "ElevenLabs".into(),
            art: ART_ELEVENLABS.into(),
            modelle: Modelle::default(),
            schluessel: Some(elevenlabs_konto_fuer("stimme")),
            rest: BTreeMap::new(),
        });
        v
    }

    #[test]
    fn an_own_server_offers_only_its_own_models_and_needs_no_key() {
        let arten: &[(&str, &[&str])] = &[(ART_API, &[OPUS, SONNET]), (ART_EIGENER_SERVER, &[])];
        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        let roh = serde_json::json!({
            "id": "heim", "name": "Ollama", "art": ART_EIGENER_SERVER,
            "adresse": "http://localhost:11434",
            "modelle": {"normal": "llama3.2:3b", "schnell": "llama3.2:3b",
                "auswahl": ["llama3.2:3b", "qwen3:8b"]},
        });
        v.verbindungen.push(serde_json::from_value(roh).unwrap());
        v.pruefe(arten).unwrap();
        let heim = &v.verbindungen[1];
        assert_eq!(heim.adresse(), "http://localhost:11434");
        assert!(!heim.kostet());

        v.waehle_frei("heim", "qwen3:8b", "low", arten, AUFWAENDE)
            .unwrap();
        assert_eq!(v.fuer(Tutor::Frei).unwrap().modelle.schnell, "qwen3:8b");
        assert!(v
            .waehle_frei("heim", OPUS, "low", arten, AUFWAENDE)
            .is_err());
        v.pruefe(arten).unwrap();

        // The address is in the file of this device and survives a write.
        let ordner = tempfile::tempdir().unwrap();
        v.speichere(ordner.path()).unwrap();
        assert_eq!(Verbindungen::lade(ordner.path()).unwrap().unwrap(), v);

        // Only its own keychain entry, never the one of a provider.
        v.verbindungen[1].schluessel = Some(eigener_server_konto_fuer("heim"));
        v.pruefe(arten).unwrap();
        v.verbindungen[1].schluessel = Some(STANDARD_KONTO.into());
        assert!(v.pruefe(arten).is_err());
        v.verbindungen[1].schluessel = None;
        v.verbindungen[1].modelle.normal = String::new();
        assert!(v.pruefe(arten).is_err());
    }

    #[test]
    fn the_tutor_window_picks_conversation_and_preparation_independently() {
        let mut v = mit_stimme();
        // Before any split, preparation follows `frei` and uses its strong (`normal`) model.
        assert_eq!(v.fuer(Tutor::Vorbereiten).unwrap().id, "api");
        assert_eq!(v.fuer(Tutor::Vorbereiten).unwrap().modelle.normal, OPUS);

        v.waehle_frei("abo", SONNET, "low", ARTEN, AUFWAENDE)
            .unwrap();
        let frei = v.fuer(Tutor::Frei).unwrap();
        assert_eq!(
            (frei.id.as_str(), frei.modelle.schnell.as_str()),
            ("abo", SONNET)
        );
        assert_eq!(v.tutoren.frei_aufwand.as_deref(), Some("low"));
        // Guided and preparation followed `frei` and stay where they ran.
        assert_eq!(v.fuer(Tutor::Gefuehrt).unwrap().id, "api");
        assert_eq!(v.fuer(Tutor::Vorbereiten).unwrap().id, "api");

        // Preparation can run on the same connection (abo) with its strong model without
        // overwriting the conversation model (`schnell`).
        v.waehle_vorbereiten("abo", OPUS, "high", ARTEN, AUFWAENDE)
            .unwrap();
        let vorb = v.fuer(Tutor::Vorbereiten).unwrap();
        assert_eq!(
            (vorb.id.as_str(), vorb.modelle.normal.as_str()),
            ("abo", OPUS)
        );
        assert_eq!(v.fuer(Tutor::Frei).unwrap().modelle.schnell, SONNET);
        // Each has its own thinking level (0.8.18).
        assert_eq!(v.tutoren.vorbereiten_aufwand.as_deref(), Some("high"));
        assert_eq!(v.tutoren.frei_aufwand.as_deref(), Some("low"));

        let ordner = tempfile::tempdir().unwrap();
        v.speichere(ordner.path()).unwrap();
        assert_eq!(Verbindungen::lade(ordner.path()).unwrap().unwrap(), v);
    }

    #[test]
    fn preparation_effort_round_trips_and_is_omitted_when_unset() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.speichere(dir.path()).unwrap();
        let raw: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.path().join(DATEI)).unwrap())
                .unwrap();
        assert!(raw["tutoren"].get("vorbereiten_aufwand").is_none());

        v.tutoren.frei_aufwand = Some("low".into());
        v.tutoren.vorbereiten_aufwand = Some("high".into());
        v.speichere(dir.path()).unwrap();
        let geladen = Verbindungen::lade(dir.path()).unwrap().unwrap();
        assert_eq!(geladen.tutoren.frei_aufwand.as_deref(), Some("low"));
        assert_eq!(geladen.tutoren.vorbereiten_aufwand.as_deref(), Some("high"));
    }

    #[test]
    fn the_voice_an_unknown_model_or_effort_is_never_a_choice() {
        let mut v = mit_stimme();
        let vorher = v.clone();
        assert!(v
            .waehle_frei("stimme", OPUS, "low", ARTEN, AUFWAENDE)
            .is_err());
        assert!(v
            .waehle_frei("abo", "gpt-6-luna", "low", ARTEN, AUFWAENDE)
            .is_err());
        assert!(v.waehle_frei("abo", OPUS, "max", ARTEN, AUFWAENDE).is_err());
        assert!(v.waehle_frei("weg", OPUS, "low", ARTEN, AUFWAENDE).is_err());
        assert!(v
            .waehle_vorbereiten("stimme", OPUS, "low", ARTEN, AUFWAENDE)
            .is_err());
        assert!(v
            .waehle_vorbereiten("abo", "gpt-6-luna", "low", ARTEN, AUFWAENDE)
            .is_err());
        assert!(v
            .waehle_vorbereiten("weg", OPUS, "low", ARTEN, AUFWAENDE)
            .is_err());
        assert!(v
            .waehle_vorbereiten("abo", OPUS, "max", ARTEN, AUFWAENDE)
            .is_err());
        assert_eq!(v, vorher);

        v.tutoren.vorbereiten = Some("stimme".into());
        assert!(v.pruefe(ARTEN).is_err());
    }

    #[test]
    fn a_fresh_device_gets_the_key_for_both_tutors() {
        let v = Verbindungen::aus_alt(&Alt::default(), false);
        assert_eq!(v.verbindungen.len(), 1);
        let api = v.fuer(Tutor::Frei).unwrap();
        assert_eq!(api.art, ART_API);
        assert_eq!(api.schluessel.as_deref(), Some(STANDARD_KONTO));
        assert_eq!(api.modelle.normal, OPUS);
        assert_eq!(v.fuer(Tutor::Gefuehrt).unwrap().id, "api");
        v.pruefe(ARTEN).unwrap();
    }

    #[test]
    fn the_old_settings_become_connections_and_nothing_is_lost() {
        let alt = Alt {
            abo: true,
            abo_modell: Some("sonnet".into()),
            gefuehrt_modell: Some("claude-haiku-5-5".into()),
        };
        let v = Verbindungen::aus_alt(&alt, true);
        assert_eq!(v.fuer(Tutor::Frei).unwrap().art, ART_ABO);
        assert_eq!(v.fuer(Tutor::Frei).unwrap().modelle.normal, SONNET);
        assert_eq!(v.fuer(Tutor::Gefuehrt).unwrap().art, ART_API);
        assert_eq!(
            v.fuer(Tutor::Gefuehrt).unwrap().modelle.schnell,
            "claude-haiku-5-5"
        );
        // Without the engine built in, the subscription is not offered at all.
        let ohne = Verbindungen::aus_alt(&alt, false);
        assert_eq!(ohne.verbindungen.len(), 1);
        assert_eq!(ohne.fuer(Tutor::Frei).unwrap().id, "api");
    }

    #[test]
    fn a_file_round_trips_and_keeps_what_a_later_version_wrote() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Verbindungen::lade(dir.path()).unwrap(), None);
        let text = r#"{"schema":"verbindungen/1","tutoren":{"frei":"o"},"verbindungen":[
            {"id":"o","name":"OpenAI","art":"openai-api","modelle":{"normal":"x","schnell":"y"},
             "budget_usd":5,"basis_url":"https://example.org"}]}"#;
        std::fs::write(dir.path().join(DATEI), text).unwrap();
        let v = Verbindungen::lade(dir.path()).unwrap().unwrap();
        v.speichere(dir.path()).unwrap();
        let zurueck: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.path().join(DATEI)).unwrap())
                .unwrap();
        assert_eq!(zurueck["verbindungen"][0]["budget_usd"], 5);
        assert_eq!(
            zurueck["verbindungen"][0]["basis_url"],
            "https://example.org"
        );
        // Kept, but no tutor of this version may take it.
        assert!(v.pruefe(ARTEN).is_err());
    }

    #[test]
    fn what_a_later_version_adds_anywhere_survives_and_missing_models_do_not_break_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let text = r#"{"schema":"verbindungen/1","oben":1,
            "tutoren":{"frei":"api","sprache":"api"},
            "verbindungen":[
              {"id":"api","name":"API","art":"anthropic-api","schluessel":"anthropic-api-key",
               "modelle":{"normal":"claude-opus-5-5","schnell":"claude-sonnet-5-5","sprache":"s"}},
              {"id":"neu","name":"Ohne Modelle","art":"claude-abo"}]}"#;
        std::fs::write(dir.path().join(DATEI), text).unwrap();
        let v = Verbindungen::lade(dir.path()).unwrap().unwrap();
        assert_eq!(v.verbindungen[1].modelle, Modelle::default());
        v.speichere(dir.path()).unwrap();
        let zurueck: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.path().join(DATEI)).unwrap())
                .unwrap();
        assert_eq!(zurueck["oben"], 1);
        assert_eq!(zurueck["tutoren"]["sprache"], "api");
        assert_eq!(zurueck["verbindungen"][0]["modelle"]["sprache"], "s");
        v.pruefe(ARTEN).unwrap();
    }

    #[test]
    fn another_schema_is_refused_and_a_broken_file_goes_aside_without_loss() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join(DATEI);
        std::fs::write(&pfad, r#"{"schema":"verbindungen/2","verbindungen":[]}"#).unwrap();
        assert!(matches!(
            Verbindungen::lade(dir.path()),
            Err(crate::Error::Rejected(_))
        ));
        std::fs::write(&pfad, "{ kaputt").unwrap();
        assert!(matches!(
            Verbindungen::lade(dir.path()),
            Err(crate::Error::Json(_))
        ));
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 11, 11).unwrap();
        assert_eq!(
            zur_seite(dir.path(), tag).unwrap(),
            "verbindungen.kaputt-2026-11-11.json"
        );
        assert!(!pfad.exists());
        std::fs::write(&pfad, "noch einmal kaputt").unwrap();
        let zweite = zur_seite(dir.path(), tag).unwrap();
        assert_eq!(zweite, "verbindungen.kaputt-2026-11-11-2.json");
        // Both broken versions are still there, byte for byte.
        assert_eq!(
            std::fs::read_to_string(dir.path().join("verbindungen.kaputt-2026-11-11.json"))
                .unwrap(),
            "{ kaputt"
        );
        assert_eq!(
            std::fs::read_to_string(dir.path().join(zweite)).unwrap(),
            "noch einmal kaputt"
        );
        assert_eq!(Verbindungen::lade(dir.path()).unwrap(), None);
    }

    #[test]
    fn without_a_connection_the_tutor_says_so_calmly() {
        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.tutoren.frei = None;
        assert_eq!(v.fuer(Tutor::Frei).unwrap_err(), OHNE_VERBINDUNG);
        assert_eq!(v.fuer(Tutor::Gefuehrt).unwrap_err(), OHNE_VERBINDUNG);
        v.tutoren.gefuehrt = Some("weg".into());
        assert_eq!(v.fuer(Tutor::Gefuehrt).unwrap_err(), OHNE_VERBINDUNG);
    }

    #[test]
    fn only_sound_settings_from_the_window_are_stored() {
        let gut = Verbindungen::aus_alt(&Alt::default(), true);
        gut.pruefe(ARTEN).unwrap();
        let mut v = gut.clone();
        v.verbindungen[1].id = "api".into();
        assert!(v.pruefe(ARTEN).is_err(), "same id twice");
        let mut v = gut.clone();
        v.verbindungen[0].modelle.normal = "gpt".into();
        assert!(v.pruefe(ARTEN).is_err(), "model of no kind");
        let mut v = gut.clone();
        v.verbindungen[0].schluessel = Some("anderes-konto".into());
        assert!(v.pruefe(ARTEN).is_err(), "someone else's keychain entry");
        let mut v = gut.clone();
        v.verbindungen[0].schluessel = Some(konto_fuer("api"));
        v.pruefe(ARTEN).unwrap();
        let mut v = gut.clone();
        v.verbindungen[0].name = " ".into();
        assert!(v.pruefe(ARTEN).is_err());
        let mut v = gut;
        v.tutoren.gefuehrt = Some("abo".into());
        assert!(
            v.pruefe(&ARTEN[..1]).is_err(),
            "a kind this build cannot run"
        );
    }

    #[test]
    fn openai_api_requires_its_own_key_and_never_takes_the_shared_one() {
        let arten = &[(ART_OPENAI_API, &["gpt-6.1-sol", "gpt-6-luna"][..])];
        let base = || Verbindungen {
            schema: SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "chatgpt".into(),
                name: "ChatGPT".into(),
                art: ART_OPENAI_API.into(),
                modelle: Modelle {
                    normal: "gpt-6.1-sol".into(),
                    schnell: "gpt-6-luna".into(),
                    ..Modelle::default()
                },
                schluessel: Some(openai_konto_fuer("chatgpt")),
                rest: BTreeMap::new(),
            }],
            tutoren: Tutoren {
                frei: Some("chatgpt".into()),
                ..Tutoren::default()
            },
            fallback: Fallback::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };
        base().pruefe(arten).unwrap();

        let mut ohne = base();
        ohne.verbindungen[0].schluessel = None;
        assert!(ohne.pruefe(arten).is_err());

        let mut geteilt = base();
        geteilt.verbindungen[0].schluessel = Some(STANDARD_KONTO.into());
        assert!(geteilt.pruefe(arten).is_err());

        let mut anthropic_name = base();
        anthropic_name.verbindungen[0].schluessel = Some(konto_fuer("chatgpt"));
        assert!(anthropic_name.pruefe(arten).is_err());
    }

    #[test]
    fn openai_abo_is_valid_without_a_key_field_and_rejected_with_one() {
        let arten = &[(ART_OPENAI_ABO, &["gpt-6.1-sol", "gpt-6-luna"][..])];
        let mut v = Verbindungen {
            schema: SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "chatgpt-abo".into(),
                name: "ChatGPT-Abo".into(),
                art: ART_OPENAI_ABO.into(),
                modelle: Modelle {
                    normal: "gpt-6.1-sol".into(),
                    schnell: "gpt-6-luna".into(),
                    ..Modelle::default()
                },
                schluessel: None,
                rest: BTreeMap::new(),
            }],
            tutoren: Tutoren {
                frei: Some("chatgpt-abo".into()),
                ..Tutoren::default()
            },
            fallback: Fallback::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };
        v.pruefe(arten).unwrap();

        v.verbindungen[0].schluessel = Some(OPENAI_ABO_KONTO.into());
        assert!(v.pruefe(arten).is_err());
    }

    #[test]
    fn google_api_requires_its_own_key_and_never_takes_another() {
        let arten = &[(ART_GOOGLE_API, &["gemini-4-argon", "gemini-3.8-flash"][..])];
        let base = || Verbindungen {
            schema: SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "gemini".into(),
                name: "Gemini".into(),
                art: ART_GOOGLE_API.into(),
                modelle: Modelle {
                    normal: "gemini-4-argon".into(),
                    schnell: "gemini-3.8-flash".into(),
                    ..Modelle::default()
                },
                schluessel: Some(google_konto_fuer("gemini")),
                rest: BTreeMap::new(),
            }],
            tutoren: Tutoren {
                frei: Some("gemini".into()),
                ..Tutoren::default()
            },
            fallback: Fallback::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };
        base().pruefe(arten).unwrap();

        let mut ohne = base();
        ohne.verbindungen[0].schluessel = None;
        assert!(ohne.pruefe(arten).is_err());

        let mut standard = base();
        standard.verbindungen[0].schluessel = Some(STANDARD_KONTO.into());
        assert!(standard.pruefe(arten).is_err());

        let mut openai_name = base();
        openai_name.verbindungen[0].schluessel = Some(openai_konto_fuer("gemini"));
        assert!(openai_name.pruefe(arten).is_err());

        let mut anthropic_name = base();
        anthropic_name.verbindungen[0].schluessel = Some(konto_fuer("gemini"));
        assert!(anthropic_name.pruefe(arten).is_err());
    }

    #[test]
    fn elevenlabs_keeps_its_own_key_and_no_tutor_may_take_it() {
        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.verbindungen.push(Verbindung {
            id: "stimme".into(),
            name: "ElevenLabs".into(),
            art: ART_ELEVENLABS.into(),
            modelle: Modelle::default(),
            schluessel: Some(elevenlabs_konto_fuer("stimme")),
            rest: BTreeMap::new(),
        });
        v.pruefe(ARTEN).unwrap();

        let mut ohne = v.clone();
        ohne.verbindungen[1].schluessel = None;
        assert!(ohne.pruefe(ARTEN).is_err());
        let mut geliehen = v.clone();
        geliehen.verbindungen[1].schluessel = Some(STANDARD_KONTO.into());
        assert!(geliehen.pruefe(ARTEN).is_err());

        // The brain's kinds never list it, so a tutor on it is refused.
        v.tutoren.frei = Some("stimme".into());
        assert!(v.pruefe(ARTEN).is_err());

        // Even when `arten` lists ElevenLabs (with no models, so settings can create it),
        // it passes `pruefe` as a connection, but no tutor may pick it.
        let mit_el: &[(&str, &[&str])] = &[
            (ART_API, &[OPUS, SONNET]),
            (ART_ABO, &[OPUS, SONNET]),
            (ART_ELEVENLABS, &[]),
        ];
        v.tutoren.frei = Some("api".into());
        v.pruefe(mit_el).unwrap();
        assert!(v
            .waehle_frei("stimme", OPUS, "low", mit_el, AUFWAENDE)
            .is_err());
        v.tutoren.frei = Some("stimme".into());
        assert!(v.pruefe(mit_el).is_err());
    }

    #[test]
    fn claude_abo_rejects_a_key_and_unknown_future_kinds_keep_theirs() {
        let mut v = Verbindungen::aus_alt(&Alt::default(), true);
        v.verbindungen[1].schluessel = Some(STANDARD_KONTO.into());
        assert!(v.pruefe(ARTEN).is_err(), "claude-abo must not take a key");
        v.verbindungen[1].schluessel = Some(konto_fuer("abo"));
        assert!(v.pruefe(ARTEN).is_err(), "claude-abo must not take a key");
        v.verbindungen[1].schluessel = None;
        v.pruefe(ARTEN).unwrap();

        v.verbindungen.push(Verbindung {
            id: "zukunft".into(),
            name: "Künftiger Anbieter".into(),
            art: "future-api".into(),
            modelle: Modelle {
                normal: "future-1".into(),
                schnell: "future-mini".into(),
                ..Modelle::default()
            },
            schluessel: Some("future-api-key-zukunft".into()),
            rest: BTreeMap::new(),
        });
        v.pruefe(ARTEN).unwrap();

        v.tutoren.frei = Some("zukunft".into());
        assert!(
            v.pruefe(ARTEN).is_err(),
            "unknown kind still cannot be assigned to a tutor"
        );
    }

    #[test]
    fn fallback_settings_default_conservatively_and_validate() {
        let mut v = Verbindungen::aus_alt(&Alt::default(), true);
        assert!(v.fallback.aktiv);
        assert!(!v.fallback.kostenpflichtig_erlauben);
        assert!(v.fallback.reihenfolge.is_empty());
        assert_eq!(v.fallback.max_tages_usd, None);
        assert_eq!(v.fallback.max_monats_usd, None);
        assert!(v.verbindungen[0].kostet());
        assert!(!v.verbindungen[1].kostet());

        v.fallback.reihenfolge = vec!["abo".into(), "api".into()];
        v.fallback.kostenpflichtig_erlauben = true;
        v.fallback.max_tages_usd = Some(2.5);
        v.fallback.max_monats_usd = Some(15.0);
        v.pruefe(ARTEN).unwrap();

        let mut doppelt = v.clone();
        doppelt.fallback.reihenfolge = vec!["abo".into(), "abo".into()];
        assert!(doppelt.pruefe(ARTEN).is_err());

        let mut unbekannt = v.clone();
        unbekannt.fallback.reihenfolge = vec!["gibts-nicht".into()];
        assert!(unbekannt.pruefe(ARTEN).is_err());

        let mut negativ = v.clone();
        negativ.fallback.max_tages_usd = Some(-1.0);
        assert!(negativ.pruefe(ARTEN).is_err());

        let mut nan = v.clone();
        nan.fallback.max_monats_usd = Some(f64::NAN);
        assert!(nan.pruefe(ARTEN).is_err());
    }

    #[test]
    fn fallback_aktiv_defaults_to_true_for_legacy_json_and_roundtrips_false() {
        let ohne_fallback: Verbindungen =
            serde_json::from_str(r#"{"schema":"verbindungen/1","verbindungen":[],"tutoren":{}}"#)
                .unwrap();
        assert!(ohne_fallback.fallback.aktiv);

        let leeres_fallback: Verbindungen = serde_json::from_str(
            r#"{"schema":"verbindungen/1","verbindungen":[],"tutoren":{},"fallback":{}}"#,
        )
        .unwrap();
        assert!(leeres_fallback.fallback.aktiv);

        let ohne_aktiv: Verbindungen = serde_json::from_str(
            r#"{"schema":"verbindungen/1","verbindungen":[],"tutoren":{},"fallback":{"kostenpflichtig_erlauben":true}}"#,
        )
        .unwrap();
        assert!(ohne_aktiv.fallback.aktiv);
        assert!(ohne_aktiv.fallback.kostenpflichtig_erlauben);

        let aus: Verbindungen = serde_json::from_str(
            r#"{"schema":"verbindungen/1","verbindungen":[],"tutoren":{},"fallback":{"aktiv":false}}"#,
        )
        .unwrap();
        assert!(!aus.fallback.aktiv);
        let json = serde_json::to_string(&aus).unwrap();
        let wieder: Verbindungen = serde_json::from_str(&json).unwrap();
        assert!(!wieder.fallback.aktiv);
    }

    #[test]
    fn fallback_reihenfolge_defaults_empty_when_missing_and_roundtrips_custom_order() {
        let ohne_reihenfolge: Verbindungen = serde_json::from_str(
            r#"{"schema":"verbindungen/1","verbindungen":[],"tutoren":{},"fallback":{"aktiv":true}}"#,
        )
        .unwrap();
        assert!(ohne_reihenfolge.fallback.reihenfolge.is_empty());

        let mit_reihenfolge: Verbindungen = serde_json::from_str(
            r#"{"schema":"verbindungen/1","verbindungen":[{"id":"a","name":"A","art":"claude-abo"},{"id":"b","name":"B","art":"openai-abo"}],"tutoren":{},"fallback":{"reihenfolge":["b","a"]}}"#,
        )
        .unwrap();
        assert_eq!(mit_reihenfolge.fallback.reihenfolge, vec!["b", "a"]);
        let json = serde_json::to_string(&mit_reihenfolge).unwrap();
        let wieder: Verbindungen = serde_json::from_str(&json).unwrap();
        assert_eq!(wieder.fallback.reihenfolge, vec!["b", "a"]);
    }

    #[test]
    fn openrouter_accepts_free_model_ids_and_own_key() {
        let arten = &[(ART_OPENROUTER, &["anthropic/claude-sonnet-4"][..])];
        let base = || Verbindungen {
            schema: SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "or1".into(),
                name: "OpenRouter".into(),
                art: ART_OPENROUTER.into(),
                modelle: Modelle {
                    normal: "anthropic/claude-sonnet-4".into(),
                    schnell: "google/gemini-2.5-pro".into(),
                    ..Modelle::default()
                },
                schluessel: Some(openrouter_konto_fuer("or1")),
                rest: BTreeMap::new(),
            }],
            tutoren: Tutoren {
                frei: Some("or1".into()),
                ..Tutoren::default()
            },
            fallback: Fallback::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };

        let mut ok = base();
        assert!(ok.verbindungen[0].kostet());
        ok.pruefe(arten).unwrap();

        // Arbitrary OpenRouter model IDs are allowed in both normal/schnell and tutor pickers.
        ok.verbindungen[0].modelle.normal = "deepseek/deepseek-r1:free".into();
        ok.verbindungen[0].modelle.schnell = "openai/gpt-4o".into();
        ok.pruefe(arten).unwrap();
        ok.waehle_frei(
            "or1",
            "meta-llama/llama-3.3-70b-instruct",
            "low",
            arten,
            AUFWAENDE,
        )
        .unwrap();
        ok.waehle_vorbereiten("or1", "anthropic/claude-sonnet-4", "high", arten, AUFWAENDE)
            .unwrap();

        // Invalid or empty model IDs are rejected with a provider/model hint.
        for schlecht in [
            "",
            " ",
            "ohne-slash",
            "openai/gpt 4o",
            "/leading",
            "trailing/",
            "a//b",
        ] {
            let mut m = base();
            m.verbindungen[0].modelle.normal = schlecht.into();
            let err = m.pruefe(arten).expect_err("model must fail");
            assert!(
                err.contains("provider/model"),
                "model {schlecht:?} error must mention provider/model, got: {err}"
            );
            let err_frei = m
                .waehle_frei("or1", schlecht, "low", arten, AUFWAENDE)
                .expect_err("model must fail");
            assert!(
                err_frei.contains("provider/model"),
                "model {schlecht:?} error must mention provider/model, got: {err_frei}"
            );
        }

        // Keychain isolation: must use openrouter-api-key-<id>.
        let mut ohne_key = base();
        ohne_key.verbindungen[0].schluessel = None;
        assert!(ohne_key.pruefe(arten).is_err());
        let mut fremd_key = base();
        fremd_key.verbindungen[0].schluessel = Some(openai_konto_fuer("or1"));
        assert!(fremd_key.pruefe(arten).is_err());
    }

    #[test]
    fn openrouter_auswahl_is_backwards_compatible_validated_and_excludes_unlisted() {
        let arten = &[(
            ART_OPENROUTER,
            &["anthropic/claude-sonnet-4", "openai/gpt-4o"][..],
        )];
        let dir = tempfile::tempdir().unwrap();

        // Legacy OpenRouter JSON without `auswahl` loads cleanly and exposes normal/schnell.
        let alt_json = serde_json::json!({
            "schema": SCHEMA,
            "verbindungen": [{
                "id": "or1",
                "name": "OpenRouter",
                "art": ART_OPENROUTER,
                "modelle": {
                    "normal": "anthropic/claude-sonnet-4",
                    "schnell": "google/gemini-2.5-flash"
                },
                "schluessel": openrouter_konto_fuer("or1")
            }],
            "tutoren": { "frei": "or1" }
        });
        std::fs::write(dir.path().join(DATEI), alt_json.to_string()).unwrap();
        let geladen = Verbindungen::lade(dir.path()).unwrap().unwrap();
        geladen.pruefe(arten).unwrap();
        assert!(geladen.verbindungen[0].modelle.auswahl.is_empty());
        assert_eq!(
            geladen.verbindungen[0].openrouter_modelle(),
            vec!["anthropic/claude-sonnet-4", "google/gemini-2.5-flash"]
        );

        // Non-OpenRouter connections omit empty `auswahl` when serialized.
        let standard = Verbindungen::aus_alt(&Alt::default(), false);
        let raw = serde_json::to_value(&standard).unwrap();
        assert!(raw["verbindungen"][0]["modelle"].get("auswahl").is_none());

        // Custom `auswahl` round-trips cleanly and preserves exact user order.
        let mut custom = geladen;
        custom.verbindungen[0].modelle.auswahl = vec![
            "deepseek/deepseek-r1:free".into(),
            "anthropic/claude-sonnet-4".into(),
            "meta-llama/llama-3.3-70b-instruct".into(),
        ];
        custom.verbindungen[0].modelle.normal = "deepseek/deepseek-r1:free".into();
        custom.verbindungen[0].modelle.schnell = "anthropic/claude-sonnet-4".into();
        custom.pruefe(arten).unwrap();
        custom.speichere(dir.path()).unwrap();
        let wieder = Verbindungen::lade(dir.path()).unwrap().unwrap();
        assert_eq!(
            wieder.verbindungen[0].openrouter_modelle(),
            vec![
                "deepseek/deepseek-r1:free",
                "anthropic/claude-sonnet-4",
                "meta-llama/llama-3.3-70b-instruct",
            ]
        );

        // Invalid model IDs inside `auswahl` are rejected with a provider/model hint.
        let mut kaputt = wieder;
        kaputt.verbindungen[0]
            .modelle
            .auswahl
            .push("ohne-slash".into());
        let err = kaputt.pruefe(arten).expect_err("invalid auswahl must fail");
        assert!(err.contains("provider/model"), "unexpected error: {err}");
    }

    #[test]
    fn switching_openrouter_model_preserves_legacy_models_without_auswahl() {
        let arten = &[(ART_OPENROUTER, &["anthropic/claude-sonnet-4"][..])];
        let basis = || Verbindungen {
            schema: SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "or1".into(),
                name: "OpenRouter".into(),
                art: ART_OPENROUTER.into(),
                modelle: Modelle {
                    normal: "anthropic/claude-sonnet-4".into(),
                    schnell: "deepseek/deepseek-r1:free".into(),
                    auswahl: Vec::new(),
                    rest: BTreeMap::new(),
                },
                schluessel: Some(openrouter_konto_fuer("or1")),
                rest: BTreeMap::new(),
            }],
            tutoren: Tutoren {
                frei: Some("or1".into()),
                ..Tutoren::default()
            },
            fallback: Fallback::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };

        let mut frei = basis();
        frei.waehle_frei("or1", "anthropic/claude-sonnet-4", "low", arten, AUFWAENDE)
            .unwrap();
        assert_eq!(
            frei.verbindungen[0].modelle.auswahl,
            vec!["anthropic/claude-sonnet-4", "deepseek/deepseek-r1:free"]
        );
        assert_eq!(
            frei.verbindungen[0].openrouter_modelle(),
            vec!["anthropic/claude-sonnet-4", "deepseek/deepseek-r1:free"]
        );

        let mut vorb = basis();
        vorb.waehle_vorbereiten("or1", "deepseek/deepseek-r1:free", "high", arten, AUFWAENDE)
            .unwrap();
        assert_eq!(
            vorb.verbindungen[0].modelle.auswahl,
            vec!["anthropic/claude-sonnet-4", "deepseek/deepseek-r1:free"]
        );
        assert_eq!(
            vorb.verbindungen[0].openrouter_modelle(),
            vec!["anthropic/claude-sonnet-4", "deepseek/deepseek-r1:free"]
        );
    }

    #[test]
    fn sole_openrouter_covers_all_roles_without_second_provider_key() {
        let arten = &[(
            ART_OPENROUTER,
            &["anthropic/claude-sonnet-4", "google/gemini-2.5-flash"][..],
        )];
        let v = Verbindungen {
            schema: SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "or1".into(),
                name: "OpenRouter".into(),
                art: ART_OPENROUTER.into(),
                modelle: Modelle {
                    normal: "anthropic/claude-sonnet-4".into(),
                    schnell: "google/gemini-2.5-flash".into(),
                    ..Modelle::default()
                },
                schluessel: Some(openrouter_konto_fuer("or1")),
                rest: BTreeMap::new(),
            }],
            tutoren: Tutoren {
                frei: Some("or1".into()),
                ..Tutoren::default()
            },
            fallback: Fallback::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };
        v.pruefe(arten).unwrap();
        for rolle in [Tutor::Frei, Tutor::Vorbereiten, Tutor::Gefuehrt] {
            let gewaehlt = v.fuer(rolle).unwrap();
            assert_eq!(gewaehlt.id, "or1");
            assert_eq!(gewaehlt.art, ART_OPENROUTER);
            assert_eq!(
                gewaehlt.schluessel.as_deref(),
                Some("openrouter-api-key-or1")
            );
            assert_eq!(v.fuer_oder_standard(rolle).unwrap().id, "or1");
        }
        assert!(v.google_api_verbindung().is_none());

        // Never accepts another provider's keychain slot.
        for falsch in [
            STANDARD_KONTO.to_string(),
            konto_fuer("or1"),
            openai_konto_fuer("or1"),
            google_konto_fuer("or1"),
            elevenlabs_konto_fuer("or1"),
        ] {
            let mut kaputt = v.clone();
            kaputt.verbindungen[0].schluessel = Some(falsch);
            assert!(kaputt.pruefe(arten).is_err());
        }
    }

    #[test]
    fn decision_router_setting_defaults_to_enabled_and_roundtrips() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        assert!(v.decision_router_erlaubt());
        assert!(v.google_api_verbindung().is_none());

        v.verbindungen.push(Verbindung {
            id: "g1".into(),
            name: "Gemini 1".into(),
            art: ART_GOOGLE_API.into(),
            modelle: Modelle {
                normal: "gemini-4-argon".into(),
                schnell: "gemini-3.5-flash-lite".into(),
                ..Modelle::default()
            },
            schluessel: Some(google_konto_fuer("g1")),
            rest: BTreeMap::new(),
        });
        v.verbindungen.push(Verbindung {
            id: "g2".into(),
            name: "Gemini 2".into(),
            art: ART_GOOGLE_API.into(),
            modelle: Modelle {
                normal: "gemini-4-argon".into(),
                schnell: "gemini-3.5-flash-lite".into(),
                ..Modelle::default()
            },
            schluessel: Some(google_konto_fuer("g2")),
            rest: BTreeMap::new(),
        });
        assert_eq!(v.google_api_verbindung().map(|g| g.id.as_str()), Some("g1"));
        assert_eq!(
            v.google_api_verbindungen()
                .map(|g| g.id.as_str())
                .collect::<Vec<_>>(),
            vec!["g1", "g2"]
        );

        v.decision_router = Some(false);
        assert!(!v.decision_router_erlaubt());
        v.speichere(dir.path()).unwrap();
        let geladen = Verbindungen::lade(dir.path()).unwrap().unwrap();
        assert_eq!(geladen.decision_router, Some(false));
        assert!(!geladen.decision_router_erlaubt());
    }
}
