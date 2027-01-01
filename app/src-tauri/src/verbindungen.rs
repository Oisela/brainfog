//! The connections of the tutor (`docs/format/verbindungen.md`) as commands, and the one place
//! that says which connection a tutor runs on. The rules are in `lern_core::verbindungen`; here
//! the file is found, the keys are read from the keychain, and the window may only store what
//! passes `pruefe`.

use std::collections::BTreeMap;
use std::path::Path;

use lern_core::verbindungen::modellcache::{LiveModell, ModellCache};
use lern_core::verbindungen::{
    Alt, Tutor, Verbindung, Verbindungen, ART_ABO, ART_API, ART_EIGENER_SERVER, ART_ELEVENLABS,
    ART_GOOGLE_API, ART_OPENAI_ABO, ART_OPENAI_API, ART_OPENROUTER, OPENAI_ABO_KONTO,
};
use lern_ki_http::{
    adresse_pruefen, anmeldung_vorbereiten, code_tauschen, gueltiges_token, server_modelle,
    Anbieter, ChatGptToken, Client, ElevenLabs, ElevenLabsKonfig, Gemini, GeminiKonfig, HttpFehler,
    Konfig, Modellwahl, OpenAi, OpenAiKonfig, ANMELDUNG_TIMEOUT, AUFWAENDE, AUTH_BASIS_URL,
    ERST_CLIENT_ID, GEMINI_MODELLE, LEHR_AUFWAND, LIVE_ARTEN, MODELLE, NEU_ANMELDEN, OHNE_KEY,
    OPENAI_MODELLE, OPENROUTER_MODELLE,
};
use serde::{Deserialize, Serialize};
use tauri_plugin_opener::OpenerExt;

use crate::sicherung::daten_ordner;
use crate::tutor::{blockierend, key_entfernen_aus, key_lesen_aus, key_setzen_in, known_key};

const MIT_ABO: bool = cfg!(feature = "abo-motor");

/// A kind this build can run, with what the settings show of it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ArtWahl {
    pub art: &'static str,
    pub name: &'static str,
    /// The built-in list: always there, the fallback when nothing was fetched (FB3010).
    pub modelle: &'static [Modellwahl],
    /// The provider's current models from `modelle-cache.json`, those not in `modelle` (FB3010).
    /// OpenRouter: its catalog, only offered for adding to its own allow-list (#1133).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub live: Vec<LiveModell>,
}

impl ArtWahl {
    /// Every selectable model ID of this kind: built-in first, then fetched.
    pub fn ids(&self) -> impl Iterator<Item = &str> {
        let live = self.live.iter().map(|m| m.id.as_str());
        self.modelle.iter().map(|m| m.id).chain(live)
    }

    /// Whether its connections can answer (the voice cannot).
    fn gehirn(&self) -> bool {
        lern_core::verbindungen::ist_gehirn(
            self.art,
            &self.modelle.iter().map(|m| m.id).collect::<Vec<_>>(),
        )
    }
}

/// What the pickers say next to a model that came from the provider's list, not the built-in one.
pub const LIVE_HINWEIS: &str = "vom Anbieter";

/// The last fetched model lists, loaded at start and replaced by each refresh. Empty until then:
/// the built-in lists alone.
static LIVE: std::sync::RwLock<Option<ModellCache>> = std::sync::RwLock::new(None);

fn live_setzen(cache: ModellCache) {
    *LIVE.write().unwrap_or_else(|e| e.into_inner()) = Some(cache);
}

/// The CLI takes the full names of the API (`claude --help`: "an alias … or a model's full name").
pub fn arten() -> Vec<ArtWahl> {
    match LIVE.read().unwrap_or_else(|e| e.into_inner()).as_ref() {
        Some(c) => arten_mit(c),
        None => arten_mit(&ModellCache::default()),
    }
}

/// Whether connections of `art` offer `modell`, built-in or fetched (FB3010).
pub fn art_kennt(art: &str, modell: &str) -> bool {
    kennt_in(&arten(), art, modell)
}

/// Whether any kind offers `modell`. OpenRouter's catalog is only suggestions, never a choice.
pub fn modell_waehlbar(modell: &str) -> bool {
    waehlbar_in(&arten(), modell)
}

fn kennt_in(arten: &[ArtWahl], art: &str, modell: &str) -> bool {
    arten
        .iter()
        .find(|a| a.art == art)
        .is_some_and(|a| a.ids().any(|m| m == modell))
}

fn waehlbar_in(arten: &[ArtWahl], modell: &str) -> bool {
    arten
        .iter()
        .filter(|a| a.art != ART_OPENROUTER)
        .any(|a| a.ids().any(|m| m == modell))
}

fn arten_mit(cache: &ModellCache) -> Vec<ArtWahl> {
    // `quelle`: the kind whose fetched list counts. Subscriptions have no list endpoint of their
    // own and run the models of their API.
    let art = |art, name, modelle: &'static [Modellwahl], quelle: &str| ArtWahl {
        art,
        name,
        modelle,
        live: cache
            .modelle(quelle)
            .iter()
            .filter(|l| !modelle.iter().any(|m| m.id == l.id))
            .cloned()
            .collect(),
    };
    let mut a = vec![
        art(ART_API, "API-Schlüssel", MODELLE, ART_API),
        art(
            ART_OPENAI_API,
            "ChatGPT (API-Schlüssel)",
            OPENAI_MODELLE,
            ART_OPENAI_API,
        ),
        art(
            ART_OPENAI_ABO,
            "ChatGPT-Abo",
            OPENAI_MODELLE,
            ART_OPENAI_API,
        ),
        art(
            ART_GOOGLE_API,
            "Gemini (API-Schlüssel)",
            GEMINI_MODELLE,
            ART_GOOGLE_API,
        ),
        art(
            ART_OPENROUTER,
            "OpenRouter (API-Schlüssel)",
            OPENROUTER_MODELLE,
            ART_OPENROUTER,
        ),
        art(
            ART_EIGENER_SERVER,
            "Eigener Server (Ollama, OpenAI-kompatibel)",
            &[],
            ART_EIGENER_SERVER,
        ),
        art(ART_ELEVENLABS, "ElevenLabs (Stimme)", &[], ART_ELEVENLABS),
    ];
    if MIT_ABO {
        a.push(art(
            ART_ABO,
            "Claude-Abo (Claude Code auf diesem Rechner)",
            MODELLE,
            ART_API,
        ));
    }
    a
}

/// `arten()` in the form the rules of `lern_core::verbindungen` take.
fn mit_arten<T>(f: impl FnOnce(&[(&str, &[&str])]) -> T) -> T {
    let liste = arten();
    let ids: Vec<Vec<&str>> = liste.iter().map(|a| a.ids().collect()).collect();
    let arten: Vec<(&str, &[&str])> = liste
        .iter()
        .zip(&ids)
        .map(|(a, m)| (a.art, &m[..]))
        .collect();
    f(&arten)
}

/// Value stored in `tutoren.frei_aufwand` when live turns classify effort automatically.
pub const FREI_AUFWAND_AUTO: &str = "auto";
/// Allowed choices for `tutoren.frei_aufwand` (never sent directly to provider APIs).
pub const FREI_AUFWAENDE: &[&str] = &[FREI_AUFWAND_AUTO, "low", "medium", "high"];

fn pruefe(v: &Verbindungen) -> Result<(), String> {
    mit_arten(|a| v.pruefe(a))?;
    for s in v.verbindungen.iter().filter(|s| s.ist_eigener_server()) {
        adresse_pruefen(s.adresse(), s.schluessel.is_some())?;
    }
    if let Some(a) = &v.tutoren.frei_aufwand {
        if !FREI_AUFWAENDE.contains(&a.as_str()) {
            return Err("Diese Denkstufe gibt es nicht.".into());
        }
    }
    if let Some(a) = &v.tutoren.vorbereiten_aufwand {
        if !AUFWAENDE.contains(&a.as_str()) {
            return Err("Diese Denkstufe gibt es nicht.".into());
        }
    }
    Ok(())
}

/// One entry of the one choice in the tutor window (0.7, K8): a model on a connection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FreiModell {
    pub verbindung: String,
    pub modell: String,
    /// "Claude Opus 5.5 · Claude-Abo".
    pub name: String,
    /// Provider kind (e.g. `"claude-abo"`, `"openrouter"`, `"google-api"`).
    pub art: String,
    /// Display name of the configured connection.
    pub verbindung_name: String,
    /// Display name of the model without the connection suffix.
    pub modell_name: String,
    /// `true` for paid per-call API connections, `false` for flat-rate subscriptions.
    pub kostenpflichtig: bool,
    /// `true` for saved legacy/custom IDs no longer offered by the provider (shown, not selectable).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub veraltet: bool,
}

/// What the gear of the tutor window offers and what holds now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FreiWahl {
    pub modelle: Vec<FreiModell>,
    /// The connection of the free tutor and its `schnell` (conversation); `None` without one.
    pub gewaehlt: Option<FreiModell>,
    /// The connection for preparing lessons/exercises and its `normal` (strong); `None` without one.
    pub vorbereiten: Option<FreiModell>,
    /// The connection of the guided tutor and its `normal` model; `None` without one.
    pub gefuehrt: Option<FreiModell>,
    pub aufwand: String,
    /// The effort for preparing (0.8.18), its own since "Denkstufe getrennt".
    pub vorbereiten_aufwand: String,
    pub aufwaende: &'static [&'static str],
}

fn aufwand_oder_standard(wert: Option<String>) -> String {
    wert.filter(|a| AUFWAENDE.contains(&a.as_str()))
        .unwrap_or_else(|| LEHR_AUFWAND.to_string())
}

/// The effort of the free tutor on every connection; `"auto"` (per-turn classification) if none
/// or an unknown value is stored.
pub fn frei_aufwand_aus(ordner: &Path) -> String {
    lade_aus(ordner)
        .ok()
        .and_then(|v| v.tutoren.frei_aufwand)
        .filter(|a| FREI_AUFWAENDE.contains(&a.as_str()))
        .unwrap_or_else(|| FREI_AUFWAND_AUTO.to_string())
}

/// The effort for preparing lessons/exercises and corrections; the API's default if none or an
/// unknown one is stored.
pub fn vorbereiten_aufwand_aus(ordner: &Path) -> String {
    aufwand_oder_standard(
        lade_aus(ordner)
            .ok()
            .and_then(|v| v.tutoren.vorbereiten_aufwand),
    )
}

/// Single source of truth for all selectable models of one connection:
/// OpenRouter respects its configured allow-list (`v.openrouter_modelle()`); other brain
/// connections offer every provider model plus any non-empty custom `normal`/`schnell` IDs.
pub fn modelle_fuer_verbindung(v: &Verbindung) -> Vec<FreiModell> {
    modelle_in(&arten(), v)
}

fn modelle_in(liste: &[ArtWahl], v: &Verbindung) -> Vec<FreiModell> {
    let Some(a) = liste.iter().find(|a| a.art == v.art) else {
        return Vec::new();
    };
    if !a.gehirn() {
        return Vec::new();
    }
    let kostenpflichtig = v.kostet();
    let bau = |id: &str, modell_name: &str, veraltet: bool| FreiModell {
        verbindung: v.id.clone(),
        modell: id.to_string(),
        name: format!("{modell_name} · {}", v.name),
        art: v.art.clone(),
        verbindung_name: v.name.clone(),
        modell_name: modell_name.to_string(),
        kostenpflichtig,
        veraltet,
    };
    if v.art == ART_OPENROUTER {
        return v
            .openrouter_modelle()
            .into_iter()
            .map(|id| {
                let label = OPENROUTER_MODELLE
                    .iter()
                    .find(|m| m.id == id)
                    .map(|m| m.name)
                    .or_else(|| a.live.iter().find(|m| m.id == id).map(|m| m.name.as_str()))
                    .unwrap_or(id.as_str());
                bau(&id, label, false)
            })
            .collect();
    }
    let mut out: Vec<FreiModell> = a.modelle.iter().map(|m| bau(m.id, m.name, false)).collect();
    if v.ist_eigener_server() {
        out.extend(v.modelle.auswahl.iter().map(|m| bau(m, m, false)));
    }
    out.extend(a.live.iter().map(|m| bau(&m.id, &m.name, false)));
    for id in [&v.modelle.normal, &v.modelle.schnell] {
        let id = id.trim();
        if !id.is_empty() && !out.iter().any(|m| m.modell == id) {
            out.push(bau(id, id, true));
        }
    }
    out
}

/// Every model of every connection this build can run as a brain, the voice never among them.
pub fn frei_wahl_aus(ordner: &Path) -> Result<FreiWahl, String> {
    let alle = lade_aus(ordner)?;
    let modelle: Vec<FreiModell> = alle
        .verbindungen
        .iter()
        .flat_map(modelle_fuer_verbindung)
        .collect();
    let finde = |v: &Verbindung, id: &str| {
        modelle
            .iter()
            .find(|m| m.verbindung == v.id && m.modell == id)
            .cloned()
    };
    let gewaehlt = alle
        .fuer(Tutor::Frei)
        .ok()
        .and_then(|v| finde(v, &v.modelle.schnell));
    let vorbereiten = alle
        .fuer(Tutor::Vorbereiten)
        .ok()
        .and_then(|v| finde(v, &v.modelle.normal));
    let gefuehrt = alle
        .fuer(Tutor::Gefuehrt)
        .ok()
        .and_then(|v| finde(v, &v.modelle.normal));
    Ok(FreiWahl {
        modelle,
        gewaehlt,
        vorbereiten,
        gefuehrt,
        aufwand: frei_aufwand_aus(ordner),
        vorbereiten_aufwand: vorbereiten_aufwand_aus(ordner),
        aufwaende: AUFWAENDE,
    })
}

pub fn frei_waehlen_in(
    ordner: &Path,
    verbindung: &str,
    modell: &str,
    aufwand: &str,
) -> Result<(), String> {
    let mut alle = Verbindungen::lade(ordner)
        .map_err(|_| KAPUTT.to_string())?
        .ok_or("Die Verbindungen sind noch nicht angelegt.")?;
    mit_arten(|a| alle.waehle_frei(verbindung, modell, aufwand, a, FREI_AUFWAENDE))?;
    pruefe(&alle)?;
    alle.speichere(ordner).map_err(|e| e.to_string())
}

pub fn vorbereiten_waehlen_in(
    ordner: &Path,
    verbindung: &str,
    modell: &str,
    aufwand: &str,
) -> Result<(), String> {
    let mut alle = Verbindungen::lade(ordner)
        .map_err(|_| KAPUTT.to_string())?
        .ok_or("Die Verbindungen sind noch nicht angelegt.")?;
    mit_arten(|a| alle.waehle_vorbereiten(verbindung, modell, aufwand, a, AUFWAENDE))?;
    pruefe(&alle)?;
    alle.speichere(ordner).map_err(|e| e.to_string())
}

/// The gear of the tutor window: conversation and preparation models, and the effort.
#[tauri::command]
pub async fn tutor_frei_wahl(app: tauri::AppHandle) -> Result<FreiWahl, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async { frei_wahl_aus(&daten_ordner(&app)?) }).await
}

/// Sets the conversation model and effort; the next question runs on it.
#[tauri::command]
pub async fn tutor_frei_waehlen(
    app: tauri::AppHandle,
    verbindung: String,
    modell: String,
    aufwand: String,
) -> Result<(), String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        frei_waehlen_in(&daten_ordner(&app)?, &verbindung, &modell, &aufwand)
    })
    .await
}

/// Sets the preparation model (0.8, S2) and its effort (0.8.18); the next lesson/exercise
/// preparation runs on it.
#[tauri::command]
pub async fn tutor_vorbereiten_waehlen(
    app: tauri::AppHandle,
    verbindung: String,
    modell: String,
    aufwand: String,
) -> Result<(), String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        vorbereiten_waehlen_in(&daten_ordner(&app)?, &verbindung, &modell, &aufwand)
    })
    .await
}

/// What a tutor says while the file cannot be read; the settings offer the way back.
pub const KAPUTT: &str = "Die Datei mit deinen Verbindungen lässt sich nicht lesen. Unter Einstellungen › Verbindungen kannst du sie neu anlegen.";

/// The file, or what it would say before the window brought the old settings.
pub fn lade_aus(ordner: &Path) -> Result<Verbindungen, String> {
    Ok(Verbindungen::lade(ordner)
        .map_err(|_| KAPUTT.to_string())?
        .unwrap_or_else(|| Verbindungen::aus_alt(&Alt::default(), MIT_ABO)))
}

/// Result of searching for a fallback connection with cost protection (KF2389).
#[derive(Debug, Clone, PartialEq)]
pub struct AusweichErgebnis {
    pub verbindung: Option<Verbindung>,
    pub kostenschutz: Option<lern_core::limit::KostenschutzSperre>,
}

/// Whether automatic fallback to other connections is enabled in `ordner`.
/// Returns `false` when the settings file cannot be read (matching `ausweichen_mit_kostenschutz_aus`).
pub fn fallback_aktiv_aus(ordner: &Path) -> bool {
    lade_aus(ordner).is_ok_and(|alle| alle.fallback.aktiv)
}

/// The connection to try when the one in use hit its limit, outage, or missing auth (AW1, KF2389):
/// enforces cost protection before switching to paid per-call API connections.
pub fn ausweichen_mit_kostenschutz_aus(
    ordner: &Path,
    nicht: &[&str],
    sperren: &lern_core::limit::Sperren,
    jetzt: chrono::DateTime<chrono::FixedOffset>,
    kosten: lern_core::limit::FallbackKosten,
) -> AusweichErgebnis {
    let Ok(alle) = lade_aus(ordner) else {
        return AusweichErgebnis {
            verbindung: None,
            kostenschutz: None,
        };
    };
    mit_arten(
        |a| match alle.ausweichen_mit_kostenschutz(nicht, sperren, jetzt, a, kosten) {
            lern_core::limit::AusweichWahl::Verbindung(v) => AusweichErgebnis {
                verbindung: Some(v.clone()),
                kostenschutz: None,
            },
            lern_core::limit::AusweichWahl::Kostenschutz(sperre) => AusweichErgebnis {
                verbindung: None,
                kostenschutz: Some(sperre),
            },
            lern_core::limit::AusweichWahl::Keine => AusweichErgebnis {
                verbindung: None,
                kostenschutz: None,
            },
        },
    )
}

/// Model and thinking level he picked for one lesson (0.8.22, MW1). Comes from the window, checked
/// like the setting, never stored.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct LektionModell {
    pub verbindung: String,
    pub modell: String,
    pub aufwand: String,
}

/// Connection, model and effort of one preparation on his pick: the stored choice with it laid
/// over, in memory only, so the default of "Lektion vorbereiten" stays.
pub fn vorbereiten_einmal_aus(
    ordner: &Path,
    w: &LektionModell,
) -> Result<(Verbindung, String, String), String> {
    let mut alle = lade_aus(ordner)?;
    mit_arten(|a| alle.waehle_vorbereiten(&w.verbindung, &w.modell, &w.aufwand, a, AUFWAENDE))?;
    let v = fuer_in(&alle, Tutor::Vorbereiten)?;
    let m = v.modelle.normal.clone();
    Ok((v, m, w.aufwand.clone()))
}

/// Validates one guided-session connection and model without modifying `verbindungen.json`.
pub fn gefuehrt_einmal_aus(ordner: &Path, id: &str, modell: &str) -> Result<Verbindung, String> {
    let mut alle = lade_aus(ordner)?;
    mit_arten(|a| alle.waehle_vorbereiten(id, modell, AUFWAENDE[0], a, AUFWAENDE))?;
    let v = alle
        .verbindungen
        .iter()
        .find(|v| v.id == id)
        .cloned()
        .ok_or_else(|| "Die Verbindung dieser Sitzung gibt es nicht mehr.".to_string())?;
    pruefe_gebaut(v)
}

/// The connection a tutor runs on, if this build can run it.
pub fn fuer_aus(ordner: &Path, tutor: Tutor) -> Result<Verbindung, String> {
    fuer_in(&lade_aus(ordner)?, tutor)
}

/// Connection for fast helper tasks: prefers `Tutor::Gefuehrt` and falls back to `Tutor::Frei`
/// when only the free tutor is configured.
pub fn fuer_schnell_aus(ordner: &Path) -> Result<Verbindung, String> {
    let alle = lade_aus(ordner)?;
    fuer_in(&alle, Tutor::Gefuehrt).or_else(|_| fuer_in(&alle, Tutor::Frei))
}

/// A specific configured connection by ID, if this build can run it as a brain.
pub fn fuer_id_aus(ordner: &Path, id: &str) -> Result<Verbindung, String> {
    let alle = lade_aus(ordner)?;
    let v = alle
        .verbindungen
        .iter()
        .find(|v| v.id == id)
        .cloned()
        .ok_or_else(|| "Die Verbindung dieser Sitzung gibt es nicht mehr.".to_string())?;
    pruefe_gebaut(v)
}

fn fuer_in(alle: &Verbindungen, tutor: Tutor) -> Result<Verbindung, String> {
    pruefe_gebaut(alle.fuer(tutor)?.clone())
}

fn pruefe_gebaut(v: Verbindung) -> Result<Verbindung, String> {
    if !arten().iter().any(|a| a.art == v.art && a.gehirn()) {
        return Err(format!(
            "„{}“: Diese Art von Verbindung gibt es in dieser Fassung der App nicht. Wähle eine andere unter Einstellungen › Verbindungen.",
            v.name
        ));
    }
    Ok(v)
}

/// Any brain connection of this build behind one [`Anbieter`] implementation.
pub enum Motor {
    #[cfg(feature = "abo-motor")]
    Abo(crate::abo_motor::AboTransport),
    Api(Client),
    OpenAi(OpenAi),
    Gemini(Gemini),
}

impl Anbieter for Motor {
    fn modell_name(&self) -> &str {
        match self {
            #[cfg(feature = "abo-motor")]
            Motor::Abo(t) => t.modell_name(),
            Motor::Api(t) => t.modell_name(),
            Motor::OpenAi(t) => t.modell_name(),
            Motor::Gemini(t) => t.modell_name(),
        }
    }

    fn antwort_grenze(&self) -> u32 {
        match self {
            #[cfg(feature = "abo-motor")]
            Motor::Abo(t) => t.antwort_grenze(),
            Motor::Api(t) => t.antwort_grenze(),
            Motor::OpenAi(t) => t.antwort_grenze(),
            Motor::Gemini(t) => t.antwort_grenze(),
        }
    }

    fn schaetze_bitte(&self, bitte: &lern_core::dialog::Bitte) -> u64 {
        match self {
            #[cfg(feature = "abo-motor")]
            Motor::Abo(t) => t.schaetze_bitte(bitte),
            Motor::Api(t) => t.schaetze_bitte(bitte),
            Motor::OpenAi(t) => t.schaetze_bitte(bitte),
            Motor::Gemini(t) => t.schaetze_bitte(bitte),
        }
    }

    fn verbindung(&self) -> Option<&str> {
        match self {
            #[cfg(feature = "abo-motor")]
            Motor::Abo(t) => t.verbindung(),
            Motor::Api(t) => t.verbindung(),
            Motor::OpenAi(t) => t.verbindung(),
            Motor::Gemini(t) => t.verbindung(),
        }
    }

    fn kostet(&self) -> bool {
        match self {
            #[cfg(feature = "abo-motor")]
            Motor::Abo(t) => t.kostet(),
            Motor::Api(t) => t.kostet(),
            Motor::OpenAi(t) => t.kostet(),
            Motor::Gemini(t) => t.kostet(),
        }
    }

    async fn sende_bitte(
        &self,
        bitte: &lern_core::dialog::Bitte,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<lern_core::dialog::Zug, HttpFehler> {
        match self {
            #[cfg(feature = "abo-motor")]
            Motor::Abo(t) => t.sende_bitte(bitte, text).await,
            Motor::Api(t) => t.sende_bitte(bitte, text).await,
            Motor::OpenAi(t) => t.sende_bitte(bitte, text).await,
            Motor::Gemini(t) => t.sende_bitte(bitte, text).await,
        }
    }

    async fn sende_bitte_mit_aufwand(
        &self,
        bitte: &lern_core::dialog::Bitte,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<lern_core::dialog::Zug, HttpFehler> {
        match self {
            #[cfg(feature = "abo-motor")]
            Motor::Abo(t) => t.sende_bitte_mit_aufwand(bitte, aufwand, text).await,
            Motor::Api(t) => t.sende_bitte_mit_aufwand(bitte, aufwand, text).await,
            Motor::OpenAi(t) => t.sende_bitte_mit_aufwand(bitte, aufwand, text).await,
            Motor::Gemini(t) => t.sende_bitte_mit_aufwand(bitte, aufwand, text).await,
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn motor_aus_geheimnis(
    v: &Verbindung,
    modell: String,
    aufwand: &str,
    max_tokens: u32,
    geheimnis: Option<String>,
    #[cfg_attr(not(feature = "abo-motor"), allow(unused_variables))] daten: &Path,
    #[cfg(feature = "abo-motor")] abo: &std::sync::Arc<crate::abo_motor::AboState>,
) -> Result<Motor, String> {
    match v.art.as_str() {
        #[cfg(feature = "abo-motor")]
        ART_ABO => Ok(Motor::Abo(crate::abo_motor::AboTransport::neu(
            &modell,
            aufwand,
            daten,
            std::sync::Arc::clone(abo),
        ))),
        #[cfg(not(feature = "abo-motor"))]
        ART_ABO => Err("Das Abo gibt es in dieser Fassung der App nicht.".into()),
        ART_API => {
            let k = geheimnis.ok_or(OHNE_KEY)?;
            let konfig = Konfig {
                modell,
                max_tokens,
                aufwand: aufwand.into(),
                ..Konfig::default()
            };
            let client = Client::neu(&k, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()))
                .mit_wiretap(crate::inspektor::http_wiretap());
            drop(k);
            Ok(Motor::Api(client))
        }
        ART_OPENAI_API => {
            let k = geheimnis.ok_or(OHNE_KEY)?;
            let konfig = OpenAiKonfig {
                modell,
                max_tokens,
                aufwand: Some(aufwand.into()),
                ..OpenAiKonfig::default()
            };
            let client = OpenAi::neu(&k, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()))
                .mit_wiretap(crate::inspektor::http_wiretap());
            drop(k);
            Ok(Motor::OpenAi(client))
        }
        ART_OPENAI_ABO => {
            let token = geheimnis.ok_or(NEU_ANMELDEN)?;
            let konfig = OpenAiKonfig {
                modell,
                max_tokens,
                abo: true,
                aufwand: Some(aufwand.into()),
                ..OpenAiKonfig::default()
            };
            let client = OpenAi::neu(&token, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()))
                .mit_wiretap(crate::inspektor::http_wiretap());
            drop(token);
            Ok(Motor::OpenAi(client))
        }
        ART_GOOGLE_API => {
            let k = geheimnis.ok_or(OHNE_KEY)?;
            let konfig = GeminiKonfig {
                modell,
                max_tokens,
                aufwand: Some(aufwand.into()),
                ..GeminiKonfig::default()
            };
            let client = Gemini::neu(&k, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()))
                .mit_wiretap(crate::inspektor::http_wiretap());
            drop(k);
            Ok(Motor::Gemini(client))
        }
        ART_OPENROUTER => {
            let k = geheimnis.ok_or(OHNE_KEY)?;
            let konfig = OpenAiKonfig {
                max_tokens,
                aufwand: Some(aufwand.into()),
                ..OpenAiKonfig::openrouter(modell)
            };
            let client = OpenAi::openrouter(&k, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()))
                .mit_wiretap(crate::inspektor::http_wiretap());
            drop(k);
            Ok(Motor::OpenAi(client))
        }
        ART_EIGENER_SERVER => {
            let k = geheimnis.ok_or(OHNE_KEY)?;
            let client = OpenAi::eigener_server(v.adresse(), &k, modell, max_tokens)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()))
                .mit_wiretap(crate::inspektor::http_wiretap());
            drop(k);
            Ok(Motor::OpenAi(client))
        }
        _ => Err(format!(
            "„{}“: Diese Art von Verbindung gibt es in dieser Fassung der App nicht. Wähle eine andere unter Einstellungen › Verbindungen.",
            v.name
        )),
    }
}

/// The client of an own server with its key, if it has one.
pub(crate) async fn eigener_client(
    v: &Verbindung,
    modell: String,
    max_tokens: u32,
    retry: bool,
) -> Result<OpenAi, String> {
    let k = key(v, retry).await?.ok_or(OHNE_KEY)?;
    Ok(OpenAi::eigener_server(v.adresse(), &k, modell, max_tokens)
        .map_err(|e| e.to_string())?
        .mit_verbindung(Some(v.id.clone())))
}

/// Whether an own server of this device offers `modell`.
pub fn eigener_server_hat(ordner: &Path, modell: &str) -> bool {
    lade_aus(ordner).is_ok_and(|alle| {
        alle.verbindungen
            .iter()
            .filter(|v| v.ist_eigener_server())
            .flat_map(modelle_fuer_verbindung)
            .any(|m| m.modell == modell)
    })
}

/// Builds the provider engine for one call on connection `v`, reading its key or OAuth token.
#[cfg_attr(not(feature = "abo-motor"), allow(unused_variables))]
pub async fn motor_fuer_daten(
    daten: &std::path::Path,
    tutor: &crate::tutor::TutorState,
    v: &Verbindung,
    modell: String,
    aufwand: &str,
    max_tokens: u32,
    retry: bool,
) -> Result<Motor, String> {
    let geheimnis = match v.art.as_str() {
        ART_ABO => None,
        ART_OPENAI_ABO => Some(chatgpt_token(retry).await?),
        ART_API | ART_OPENAI_API | ART_GOOGLE_API | ART_OPENROUTER | ART_EIGENER_SERVER => {
            key(v, retry).await?
        }
        _ => None,
    };
    motor_aus_geheimnis(
        v,
        modell,
        aufwand,
        max_tokens,
        geheimnis,
        daten,
        #[cfg(feature = "abo-motor")]
        &tutor.abo,
    )
}

/// Builds the provider engine for one call on connection `v`, reading its key or OAuth token.
pub async fn motor_fuer(
    app: &tauri::AppHandle,
    tutor: &crate::tutor::TutorState,
    v: &Verbindung,
    modell: String,
    aufwand: &str,
    max_tokens: u32,
    retry: bool,
) -> Result<Motor, String> {
    let daten = daten_ordner(app)?;
    motor_fuer_daten(&daten, tutor, v, modell, aufwand, max_tokens, retry).await
}

pub fn fuer(app: &tauri::AppHandle, tutor: Tutor) -> Result<Verbindung, String> {
    fuer_aus(&daten_ordner(app)?, tutor)
}

pub fn fuer_schnell(app: &tauri::AppHandle) -> Result<Verbindung, String> {
    fuer_schnell_aus(&daten_ordner(app)?)
}

pub fn fuer_id(app: &tauri::AppHandle, id: &str) -> Result<Verbindung, String> {
    fuer_id_aus(&daten_ordner(app)?, id)
}

/// Resolves the connection for standard app tasks (corrections, generated exams, sheets,
/// lesson panel): uses the configured tutor connection first (so a sole OpenRouter key covers
/// every role), falling back to a legacy `STANDARD_KONTO` connection only when the tutor slot
/// is unset or known to have no key while the legacy key may exist.
pub fn standard_verbindung_aus(ordner: &Path, tutor: Tutor) -> Result<Verbindung, String> {
    let alle = lade_aus(ordner)?;
    let v = alle.fuer_oder_standard(tutor)?;
    if !arten().iter().any(|a| a.art == v.art && a.gehirn()) {
        return Err(format!(
            "„{}“: Diese Art von Verbindung gibt es in dieser Fassung der App nicht. Wähle eine andere unter Einstellungen › Verbindungen.",
            v.name
        ));
    }
    // His own server never hands over to a provider by itself.
    if v.schluessel.is_some() && !key_may_exist(v) && !v.ist_eigener_server() {
        if let Some(legacy) = alle.verbindungen.iter().find(|c| {
            c.id != v.id
                && c.schluessel.as_deref() == Some(lern_core::verbindungen::STANDARD_KONTO)
                && key_may_exist(c)
        }) {
            return Ok(legacy.clone());
        }
    }
    Ok(v.clone())
}

pub fn standard_verbindung(app: &tauri::AppHandle, tutor: Tutor) -> Result<Verbindung, String> {
    standard_verbindung_aus(&daten_ordner(app)?, tutor)
}

/// Whether the standard task connection (`tutor`) in `ordner` may have credentials, which model
/// ID it uses, and whether calls on it cost API budget (`Verbindung::kostet`).
pub fn standard_verbindung_bereit_aus(ordner: &Path, tutor: Tutor) -> (bool, String, bool) {
    let fallback_modell = match tutor {
        Tutor::Frei => lern_ki_http::STANDARD_MODELL.to_string(),
        Tutor::Vorbereiten | Tutor::Gefuehrt => lern_ki_http::LEHR_MODELL.to_string(),
    };
    let Ok(v) = standard_verbindung_aus(ordner, tutor) else {
        return (false, fallback_modell, true);
    };
    let bereit = match v.art.as_str() {
        ART_ABO => true,
        ART_OPENAI_ABO => known_key(OPENAI_ABO_KONTO) != Some(false),
        _ => v.schluessel.is_none() || key_may_exist(&v),
    };
    let kostet = v.kostet();
    let modell = match tutor {
        Tutor::Frei => {
            if v.modelle.schnell.is_empty() {
                v.modelle.normal
            } else {
                v.modelle.schnell
            }
        }
        Tutor::Vorbereiten | Tutor::Gefuehrt => v.modelle.normal,
    };
    (bereit, modell, kostet)
}

/// Whether the standard task connection (`tutor`) may have credentials, which model ID it uses,
/// and whether calls on it cost API budget (`Verbindung::kostet`).
pub fn standard_verbindung_bereit(app: &tauri::AppHandle, tutor: Tutor) -> (bool, String, bool) {
    let fallback_modell = match tutor {
        Tutor::Frei => lern_ki_http::STANDARD_MODELL.to_string(),
        Tutor::Vorbereiten | Tutor::Gefuehrt => lern_ki_http::LEHR_MODELL.to_string(),
    };
    let Ok(ordner) = daten_ordner(app) else {
        return (
            crate::tutor::standard_key_may_exist(),
            fallback_modell,
            true,
        );
    };
    standard_verbindung_bereit_aus(&ordner, tutor)
}

/// What the tutor window says it ran on: "Claude-Abo · Opus 5.5".
pub fn bezeichnung(v: &Verbindung, modell: &str) -> String {
    let m = MODELLE
        .iter()
        .chain(OPENAI_MODELLE.iter())
        .chain(GEMINI_MODELLE.iter())
        .chain(OPENROUTER_MODELLE.iter())
        .find(|m| m.id == modell)
        .map_or(modell, |m| m.name.trim_start_matches("Claude "));
    format!("{} · {m}", v.name)
}

/// Model and connection as shown in the picker and preparation status: "Claude Opus 5.5 · Claude-Abo".
pub fn modell_name(v: &Verbindung, modell: &str) -> String {
    let m = MODELLE
        .iter()
        .chain(OPENAI_MODELLE.iter())
        .chain(GEMINI_MODELLE.iter())
        .chain(OPENROUTER_MODELLE.iter())
        .find(|m| m.id == modell)
        .map_or(modell, |m| m.name);
    format!("{m} · {}", v.name)
}

/// The key of an API connection; `None` for one without a key. An own server set up without one
/// answers with an empty key: nothing is missing there.
pub async fn key(v: &Verbindung, retry: bool) -> Result<Option<String>, String> {
    match v.schluessel.clone() {
        None if v.ist_eigener_server() => Ok(Some(String::new())),
        Some(k) => blockierend(move || key_lesen_aus(&k, retry)).await,
        None => Ok(None),
    }
}

pub fn key_may_exist(v: &Verbindung) -> bool {
    match v.schluessel.as_deref() {
        Some(account) => known_key(account) != Some(false),
        None => v.ist_eigener_server(),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct VerbindungenStand {
    pub daten: Verbindungen,
    pub arten: Vec<ArtWahl>,
    /// Per connection with a known key status. Untested connections are omitted.
    pub schluessel_da: BTreeMap<String, bool>,
    /// The file cannot be read (why, for the curious); `daten` is then only the default and
    /// nothing may be stored until [`verbindungen_neu_anlegen`] ran.
    pub kaputt: Option<String>,
    /// A subscription connection exists and `claude` is signed in to a subscription. Asked anew
    /// on every read, so it holds over restarts without anything stored.
    pub abo_angemeldet: bool,
    /// Unix seconds of the newest fetched model list; `None`: built-in lists only (FB3010).
    pub modelle_abgerufen: Option<i64>,
    /// Own servers reached over plain `http` outside the home network.
    pub server_offen: Vec<String>,
}

fn server_offen_aus(daten: &Verbindungen) -> Vec<String> {
    daten
        .verbindungen
        .iter()
        .filter(|v| v.ist_eigener_server())
        .filter(|v| adresse_pruefen(v.adresse(), false).is_ok_and(|a| a.offen))
        .map(|v| v.id.clone())
        .collect()
}

/// Only asked when there is a subscription connection: it starts a process.
async fn abo_angemeldet(daten: &Verbindungen) -> bool {
    #[cfg(feature = "abo-motor")]
    if daten.verbindungen.iter().any(|v| v.art == ART_ABO) {
        return blockierend(|| Ok(crate::abo_motor::angemeldet()))
            .await
            .unwrap_or(false);
    }
    let _ = daten;
    false
}

fn schluessel_da_aus(
    daten: &Verbindungen,
    bekannt: impl Fn(&str) -> Option<bool>,
) -> BTreeMap<String, bool> {
    let mut schluessel_da = BTreeMap::new();
    for v in &daten.verbindungen {
        if let Some(known) = v.schluessel.as_deref().and_then(&bekannt) {
            schluessel_da.insert(v.id.clone(), known);
        }
    }
    schluessel_da
}

/// Reads the settings; the first time it writes them, from what the window kept until now.
#[tauri::command]
pub async fn verbindungen_lesen(
    app: tauri::AppHandle,
    alt: Option<Alt>,
) -> Result<VerbindungenStand, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let ordner = daten_ordner(&app)?;
        let daten = match Verbindungen::lade(&ordner) {
            Ok(Some(d)) => d,
            Ok(None) => {
                let d = Verbindungen::aus_alt(&alt.unwrap_or_default(), MIT_ABO);
                d.speichere(&ordner).map_err(|e| e.to_string())?;
                d
            }
            Err(e @ (lern_core::Error::Json(_) | lern_core::Error::Rejected(_))) => {
                return Ok(VerbindungenStand {
                    daten: Verbindungen::aus_alt(&Alt::default(), MIT_ABO),
                    arten: arten(),
                    schluessel_da: BTreeMap::new(),
                    kaputt: Some(e.to_string()),
                    abo_angemeldet: false,
                    modelle_abgerufen: live_zuletzt(),
                    server_offen: Vec::new(),
                })
            }
            Err(e) => return Err(e.to_string()),
        };
        let schluessel_da = schluessel_da_aus(&daten, known_key);
        Ok(VerbindungenStand {
            abo_angemeldet: abo_angemeldet(&daten).await,
            server_offen: server_offen_aus(&daten),
            daten,
            arten: arten(),
            schluessel_da,
            kaputt: None,
            modelle_abgerufen: live_zuletzt(),
        })
    })
    .await
}

fn live_zuletzt() -> Option<i64> {
    LIVE.read()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .and_then(ModellCache::zuletzt)
}

/// A refresh of the model lists, for the settings: when they are from, whether anything new came,
/// and one calm line per provider that failed (its last good list stays).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ModellAbruf {
    pub abgerufen: Option<i64>,
    pub geaendert: bool,
    pub fehler: Vec<String>,
}

/// One refresh at a time, so two never write the cache over each other.
static ABRUF: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());

fn anbieter_name(art: &str) -> &'static str {
    match art {
        ART_API => "Anthropic",
        ART_OPENAI_API => "OpenAI",
        ART_GOOGLE_API => "Gemini",
        ART_OPENROUTER => "OpenRouter",
        _ => "Anbieter",
    }
}

/// Fetches the list of every kind with a connection whose list is missing or old (all with
/// `erzwingen`), trying its connections in file order until one answers. A failure keeps the
/// last good list; without one the built-in list holds. Returns the new cache for [`LIVE`].
async fn aktualisieren_in<F, Fut>(
    ordner: &Path,
    jetzt: i64,
    erzwingen: bool,
    mut holen: F,
) -> (ModellAbruf, ModellCache)
where
    F: FnMut(Verbindung) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<LiveModell>, String>>,
{
    let mut cache = ModellCache::lade(ordner);
    let alle = lade_aus(ordner).map(|a| a.verbindungen).unwrap_or_default();
    let mut fehler = Vec::new();
    let mut geaendert = false;
    for art in LIVE_ARTEN {
        let vs: Vec<Verbindung> = alle.iter().filter(|v| v.art == *art).cloned().collect();
        if vs.is_empty() || (!erzwingen && !cache.abgelaufen(art, jetzt)) {
            continue;
        }
        let mut letzter = None;
        for v in vs {
            match holen(v).await {
                Ok(m) if !m.is_empty() => {
                    geaendert |= cache.setze(art, jetzt, m);
                    letzter = None;
                    break;
                }
                Ok(_) => letzter = Some("Der Anbieter hat keine Modelle gemeldet.".to_string()),
                Err(e) => letzter = Some(e),
            }
        }
        if let Some(e) = letzter {
            fehler.push(format!("{}: {e}", anbieter_name(art)));
        }
    }
    if geaendert {
        if let Err(e) = cache.speichere(ordner) {
            fehler.push(format!("Die Modellliste ließ sich nicht speichern: {e}"));
        }
    }
    let abruf = ModellAbruf {
        abgerufen: cache.zuletzt(),
        geaendert,
        fehler,
    };
    (abruf, cache)
}

fn abruf_fehlertext(e: HttpFehler, key: &str) -> String {
    let meldung = match e {
        HttpFehler::KeineVerbindung(_) => "Anbieter nicht erreichbar.".into(),
        HttpFehler::Netz(m) if !m.trim().is_empty() => m,
        HttpFehler::Netz(_) => "Die Modellliste konnte nicht abgerufen werden.".into(),
        andere => andere.to_string(),
    };
    fehler_ohne_key(meldung, key)
}

/// The live list of one connection. OpenRouter's catalog is public; the others need their key,
/// which never shows up in a message.
async fn hole_live(v: Verbindung) -> Result<Vec<LiveModell>, String> {
    let k = if v.art == ART_OPENROUTER {
        None
    } else {
        let k = match key_may_exist(&v) {
            true => key(&v, false).await?,
            false => None,
        };
        Some(k.ok_or("Kein Schlüssel im Schlüsselbund.")?)
    };
    lern_ki_http::modelle_abrufen(&v.art, k.as_deref(), None)
        .await
        .map_err(|e| abruf_fehlertext(e, k.as_deref().unwrap_or("")))
}

pub async fn modelle_aktualisieren_aus(ordner: &Path, erzwingen: bool) -> ModellAbruf {
    let _einer = ABRUF.lock().await;
    let jetzt = chrono::Utc::now().timestamp();
    let (abruf, cache) = aktualisieren_in(ordner, jetzt, erzwingen, hole_live).await;
    live_setzen(cache);
    abruf
}

/// At start: the last fetched lists at once, a fresh fetch in the background when they are old.
/// Never holds the start; a failure is silent and the built-in lists hold.
pub fn modelle_beim_start(app: &tauri::AppHandle) {
    let Ok(ordner) = daten_ordner(app) else {
        return;
    };
    live_setzen(ModellCache::lade(&ordner));
    tauri::async_runtime::spawn(async move {
        modelle_aktualisieren_aus(&ordner, false).await;
    });
}

/// "Aktualisieren" in the settings (`erzwingen`), or a quiet check when they open.
#[tauri::command]
pub async fn modelle_aktualisieren(
    app: tauri::AppHandle,
    erzwingen: bool,
) -> Result<ModellAbruf, String> {
    let mut abruf = modelle_aktualisieren_aus(&daten_ordner(&app)?, erzwingen).await;
    let sprache = crate::sprache_von(&app);
    for e in &mut abruf.fehler {
        *e = crate::uebersetze(sprache, std::mem::take(e));
    }
    Ok(abruf)
}

fn fehler_ohne_key(meldung: String, key: &str) -> String {
    if key.is_empty() {
        meldung
    } else {
        meldung.replace(key, "[Schlüssel ausgeblendet]")
    }
}

fn openrouter_modelle_pruefen(
    normal: Option<&str>,
    schnell: Option<&str>,
) -> Result<String, String> {
    let normal = normal.map(str::trim).unwrap_or("");
    if !lern_core::verbindungen::openrouter_modell_gueltig(normal) {
        return Err(HttpFehler::ModellUnbekannt.to_string());
    }
    if let Some(s) = schnell.map(str::trim) {
        if !lern_core::verbindungen::openrouter_modell_gueltig(s) {
            return Err(HttpFehler::ModellUnbekannt.to_string());
        }
    }
    Ok(normal.to_string())
}

/// Checks an API key for one of the key-based providers without storing or exposing it.
async fn schluessel_testen(
    art: &str,
    key: String,
    normal: Option<&str>,
    schnell: Option<&str>,
) -> Result<String, String> {
    let k = key.trim().to_string();
    if k.is_empty() {
        return Err("Bitte zuerst einen Schlüssel eingeben.".into());
    }
    let pruef = match art {
        ART_API => {
            let client = Client::neu(&k, Konfig::default())
                .map_err(|e| fehler_ohne_key(e.to_string(), &k))?;
            client.pruefen().await
        }
        ART_OPENAI_API => {
            let client = OpenAi::neu(&k, OpenAiKonfig::default())
                .map_err(|e| fehler_ohne_key(e.to_string(), &k))?;
            client.pruefen().await
        }
        ART_GOOGLE_API => {
            let client = Gemini::neu(&k, GeminiKonfig::default())
                .map_err(|e| fehler_ohne_key(e.to_string(), &k))?;
            client.pruefen().await
        }
        ART_OPENROUTER => {
            let modell = openrouter_modelle_pruefen(normal, schnell)?;
            let client = OpenAi::openrouter(&k, OpenAiKonfig::openrouter(modell))
                .map_err(|e| fehler_ohne_key(e.to_string(), &k))?;
            client.pruefen().await
        }
        ART_ELEVENLABS => {
            let client = ElevenLabs::neu(&k, ElevenLabsKonfig::default())
                .map_err(|e| fehler_ohne_key(e.to_string(), &k))?;
            client.pruefen().await
        }
        _ => return Err("Diese Art von Verbindung nutzt keinen API-Schlüssel.".into()),
    };
    pruef.map_err(|e| fehler_ohne_key(e.to_string(), &k))?;
    Ok("Der Schlüssel funktioniert.".into())
}

/// Tests an unsaved API key directly without storing or logging it.
#[tauri::command]
pub async fn verbindung_key_testen(
    state: tauri::State<'_, crate::AppState>,
    art: String,
    key: String,
    modell_normal: Option<String>,
    modell_schnell: Option<String>,
) -> Result<String, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal(
        sprache,
        schluessel_testen(
            &art,
            key,
            modell_normal.as_deref(),
            modell_schnell.as_deref(),
        )
        .await,
    )
    .map(|text| crate::uebersetze(sprache, text))
}

async fn api_verbindung_testen<L, LFut, P, PFut>(
    v: &Verbindung,
    lese_key: L,
    pruefe_key: P,
) -> Result<String, String>
where
    L: FnOnce(Verbindung, bool) -> LFut,
    LFut: std::future::Future<Output = Result<Option<String>, String>>,
    P: FnOnce(String, String, Option<String>, Option<String>) -> PFut,
    PFut: std::future::Future<Output = Result<String, String>>,
{
    if v.art == ART_OPENROUTER {
        openrouter_modelle_pruefen(Some(&v.modelle.normal), Some(&v.modelle.schnell))?;
    }
    // Explicit user click: retry even if an earlier automatic keychain read was dismissed.
    let k = lese_key(v.clone(), true)
        .await?
        .ok_or("Für diese Verbindung liegt kein Schlüssel im Schlüsselbund.")?;
    pruefe_key(
        v.art.clone(),
        k,
        Some(v.modelle.normal.clone()),
        Some(v.modelle.schnell.clone()),
    )
    .await
}

/// What "Verbindung prüfen" found out about an own server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ServerBefund {
    /// The address as it is stored.
    pub adresse: String,
    pub modelle: Vec<String>,
    /// Plain `http` outside the home network: everything sent there can be read on the way.
    pub offen: bool,
}

/// Asks an own server for its models. `v`: the stored connection; its key counts only for the
/// very address it was stored for.
async fn server_pruefen_mit<L, LFut>(
    adresse: &str,
    neuer_key: Option<String>,
    v: Option<Verbindung>,
    lese_key: L,
) -> Result<ServerBefund, String>
where
    L: FnOnce(Verbindung) -> LFut,
    LFut: std::future::Future<Output = Result<Option<String>, String>>,
{
    let neuer_key = neuer_key
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty());
    let ziel = adresse_pruefen(adresse, neuer_key.is_some())?;
    let k = match (neuer_key, v) {
        (Some(k), _) => k,
        (None, Some(v))
            if v.schluessel.is_some()
                && adresse_pruefen(v.adresse(), true).is_ok_and(|a| a.url == ziel.url) =>
        {
            lese_key(v).await?.ok_or(OHNE_KEY)?
        }
        _ => String::new(),
    };
    let modelle = server_modelle(&ziel.url, &k)
        .await
        .map_err(|e| fehler_ohne_key(e.to_string(), &k))?;
    Ok(ServerBefund {
        adresse: ziel.url,
        modelle,
        offen: ziel.offen,
    })
}

/// "Verbindung prüfen" of an own server, stored (`id`) or still being typed in. Stores nothing.
#[tauri::command]
pub async fn verbindung_server_pruefen(
    app: tauri::AppHandle,
    adresse: String,
    key: Option<String>,
    id: Option<String>,
) -> Result<ServerBefund, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let v = match id {
            Some(id) => lade_aus(&daten_ordner(&app)?)?
                .verbindungen
                .into_iter()
                .find(|v| v.id == id && v.ist_eigener_server()),
            None => None,
        };
        server_pruefen_mit(&adresse, key, v, |v| async move {
            crate::verbindungen::key(&v, true).await
        })
        .await
    })
    .await
}

/// "Verbindung testen": whether this connection would answer now, in one sentence. Costs nothing:
/// the API is asked for its models, the subscription only for the sign-in of `claude`.
#[tauri::command]
pub async fn verbindung_testen(app: tauri::AppHandle, id: String) -> Result<String, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let ordner = daten_ordner(&app)?;
        let v = lade_aus(&ordner)?
            .verbindungen
            .into_iter()
            .find(|v| v.id == id)
            .ok_or("Diese Verbindung gibt es nicht mehr.")?;
        match v.art.as_str() {
            ART_API | ART_OPENAI_API | ART_GOOGLE_API | ART_OPENROUTER | ART_ELEVENLABS => {
                api_verbindung_testen(
                    &v,
                    |v, retry| async move { key(&v, retry).await },
                    |art, k, normal, schnell| async move {
                        schluessel_testen(&art, k, normal.as_deref(), schnell.as_deref()).await
                    },
                )
                .await
            }
            ART_EIGENER_SERVER => {
                let adresse = v.adresse().to_string();
                server_pruefen_mit(
                    &adresse,
                    None,
                    Some(v),
                    |v| async move { key(&v, true).await },
                )
                .await
                .map(|_| "Der Server antwortet.".into())
            }
            ART_OPENAI_ABO => {
                let token = chatgpt_token(true).await?;
                let client = OpenAi::neu(
                    &token,
                    OpenAiKonfig {
                        abo: true,
                        ..OpenAiKonfig::default()
                    },
                )
                .map_err(|e| e.to_string())?;
                drop(token);
                match client.pruefen().await {
                    Ok(()) => Ok("Angemeldet, die Verbindung steht.".into()),
                    Err(HttpFehler::Unberechtigt) => Err(NEU_ANMELDEN.into()),
                    Err(e) => Err(e.to_string()),
                }
            }
            #[cfg(feature = "abo-motor")]
            ART_ABO => blockierend(move || crate::abo_motor::testen(&ordner)).await,
            _ => Err("Diese Art von Verbindung gibt es in dieser Fassung der App nicht.".into()),
        }
    })
    .await
    .map(|text| crate::uebersetze(sprache, text))
}

/// The way back from a broken file: it goes aside under a dated name, a new one is written from
/// what this device kept. Deletes nothing; the keys stay in the keychain. Returns the new name of
/// the old file.
fn neu_anlegen_in(ordner: &Path, alt: &Alt, heute: chrono::NaiveDate) -> Result<String, String> {
    let name = lern_core::verbindungen::zur_seite(ordner, heute).map_err(|e| e.to_string())?;
    Verbindungen::aus_alt(alt, MIT_ABO)
        .speichere(ordner)
        .map_err(|e| e.to_string())?;
    Ok(name)
}

#[tauri::command]
pub async fn verbindungen_neu_anlegen(
    app: tauri::AppHandle,
    alt: Option<Alt>,
) -> Result<String, String> {
    let ordner = daten_ordner(&app)?;
    neu_anlegen_in(
        &ordner,
        &alt.unwrap_or_default(),
        chrono::Local::now().date_naive(),
    )
}

/// What must hold before `nachher` replaces `vorher`.
fn speichern_pruefen(vorher: &Verbindungen, nachher: &Verbindungen) -> Result<(), String> {
    pruefe(nachher)?;
    mit_arten(|a| vorher.pruefe_loeschen(nachher, a))
}

/// Stores the settings at once. A connection that went takes its own key along, never the one the
/// rest of the app reads.
#[tauri::command]
pub async fn verbindungen_speichern(
    app: tauri::AppHandle,
    daten: Verbindungen,
) -> Result<(), String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let ordner = daten_ordner(&app)?;
        let vorher = lade_aus(&ordner)?;
        speichern_pruefen(&vorher, &daten)?;
        // Before the new address is stored: the key must never reach another server.
        for alt in adresse_gewechselt(&vorher, &daten) {
            blockierend(move || key_entfernen_aus(&alt)).await?;
        }
        daten.speichere(&ordner).map_err(|e| e.to_string())?;
        for weg in weg_ohne_standard(&vorher, &daten) {
            blockierend(move || key_entfernen_aus(&weg)).await?;
        }
        Ok(())
    })
    .await
}

/// Keychain entries of own servers that get another address: the key was given for the old one.
fn adresse_gewechselt(vorher: &Verbindungen, nachher: &Verbindungen) -> Vec<String> {
    vorher
        .verbindungen
        .iter()
        .filter(|v| v.ist_eigener_server())
        .filter(|v| {
            nachher
                .verbindungen
                .iter()
                .any(|n| n.id == v.id && n.adresse() != v.adresse())
        })
        .filter_map(|v| v.schluessel.clone())
        .collect()
}

/// Keychain entries of connections that are gone, except the shared one.
fn weg_ohne_standard(vorher: &Verbindungen, nachher: &Verbindungen) -> Vec<String> {
    let bleibt: Vec<_> = nachher
        .verbindungen
        .iter()
        .filter_map(|v| v.schluessel.as_deref())
        .collect();
    vorher
        .verbindungen
        .iter()
        .filter_map(|v| v.schluessel.clone())
        .filter(|k| k != lern_core::verbindungen::STANDARD_KONTO && !bleibt.contains(&k.as_str()))
        .collect()
}

fn konto(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
    lade_aus(&daten_ordner(app)?)?
        .verbindungen
        .into_iter()
        .find(|v| v.id == id)
        .and_then(|v| v.schluessel)
        .ok_or_else(|| "Diese Verbindung hat keinen Schlüssel.".to_string())
}

/// Into the keychain only; nothing of it is written elsewhere.
#[tauri::command]
pub async fn verbindung_key_setzen(
    app: tauri::AppHandle,
    id: String,
    key: String,
) -> Result<(), String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let konto = konto(&app, &id)?;
        blockierend(move || key_setzen_in(&konto, &key, true)).await
    })
    .await
}

#[tauri::command]
pub async fn verbindung_key_entfernen(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let konto = konto(&app, &id)?;
        blockierend(move || key_entfernen_aus(&konto)).await
    })
    .await
}

fn chatgpt_token_lesen(retry: bool) -> Result<Option<ChatGptToken>, String> {
    let Some(raw) = key_lesen_aus(OPENAI_ABO_KONTO, retry)? else {
        return Ok(None);
    };
    Ok(serde_json::from_str::<ChatGptToken>(&raw).ok())
}

pub(crate) fn chatgpt_may_be_signed_in() -> bool {
    known_key(OPENAI_ABO_KONTO) != Some(false)
}

/// The access token lives only here; the keychain holds what renews it. The lock also keeps two
/// calls from spending the same refresh token. The keychain service goes along, so a test vault
/// opened later never saves the real token under `lernplattform-test` (audit 0.6, finding 12).
static ZUGANG: tauri::async_runtime::Mutex<Option<(&'static str, ChatGptToken)>> =
    tauri::async_runtime::Mutex::const_new(None);

/// Only a refused sign-in needs a new one; without network or with the service down, waiting helps.
fn erneuern_fehler(e: HttpFehler) -> String {
    match e {
        HttpFehler::Unberechtigt | HttpFehler::Anfrage { .. } | HttpFehler::Motor(_) => {
            NEU_ANMELDEN.to_string()
        }
        e => e.to_string(),
    }
}

/// Valid OAuth access token for ChatGPT subscription calls; refreshes when expiring in <60s and
/// once after each start.
pub(crate) async fn chatgpt_token(retry: bool) -> Result<String, String> {
    let mut zugang = ZUGANG.lock().await;
    let dienst = crate::tutor::dienst();
    let token = match zugang.clone().filter(|(d, _)| *d == dienst) {
        Some((_, t)) => t,
        None => blockierend(move || chatgpt_token_lesen(retry))
            .await?
            .ok_or(NEU_ANMELDEN)?,
    };
    let (gueltig, erneuert) =
        gueltiges_token(AUTH_BASIS_URL, &token, chrono::Utc::now().timestamp())
            .await
            .map_err(erneuern_fehler)?;
    let access = gueltig.access_token.clone();
    // The old refresh token is spent now: keep the new one even if the keychain fails below.
    *zugang = Some((dienst, gueltig.clone()));
    if erneuert {
        let json = serde_json::to_string(&gueltig).map_err(|e| e.to_string())?;
        blockierend(move || key_setzen_in(OPENAI_ABO_KONTO, &json, false)).await?;
    }
    Ok(access)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChatGptStand {
    pub angemeldet: Option<bool>,
    pub email: Option<String>,
}

#[tauri::command]
pub async fn chatgpt_stand() -> Result<ChatGptStand, String> {
    let service = crate::tutor::dienst();
    let email = ZUGANG.try_lock().ok().and_then(|cached| {
        cached
            .as_ref()
            .filter(|(stored_service, _)| *stored_service == service)
            .and_then(|(_, token)| token.email.clone())
    });
    Ok(ChatGptStand {
        angemeldet: known_key(OPENAI_ABO_KONTO),
        email,
    })
}

#[tauri::command]
pub async fn chatgpt_abmelden(state: tauri::State<'_, crate::AppState>) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        *ZUGANG.lock().await = None;
        blockierend(|| key_entfernen_aus(OPENAI_ABO_KONTO)).await
    })
    .await
}

#[tauri::command]
pub async fn chatgpt_anmelden(app: tauri::AppHandle) -> Result<ChatGptStand, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let alt_client_id = blockierend(|| chatgpt_token_lesen(true))
            .await?
            .map(|t| t.client_id.clone());
        let (empfaenger, pkce, url, redirect_uri) =
            anmeldung_vorbereiten(AUTH_BASIS_URL, alt_client_id.as_deref())
                .map_err(|e| e.to_string())?;
        app.opener()
            .open_url(&url, None::<&str>)
            .map_err(|e| format!("Der Browser ließ sich nicht öffnen: {e}"))?;
        let state = pkce.state.clone();
        let cb = blockierend(move || {
            empfaenger
                .warte(&state, ANMELDUNG_TIMEOUT)
                .map_err(|e| e.to_string())
        })
        .await?;
        let client_id = cb
            .client_id
            .clone()
            .or(alt_client_id)
            .unwrap_or_else(|| ERST_CLIENT_ID.to_string());
        let token = code_tauschen(
            AUTH_BASIS_URL,
            &cb.code,
            &redirect_uri,
            &pkce.verifier,
            &client_id,
        )
        .await
        .map_err(|e| e.to_string())?;
        let json = serde_json::to_string(&token).map_err(|e| e.to_string())?;
        blockierend(move || key_setzen_in(OPENAI_ABO_KONTO, &json, true)).await?;
        let stand = ChatGptStand {
            angemeldet: Some(true),
            email: token.email.clone(),
        };
        *ZUGANG.lock().await = Some((crate::tutor::dienst(), token));
        Ok(stand)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_about_connections_and_keys_come_in_the_language_of_the_window() {
        let dir = tempfile::tempdir().unwrap();
        let en = |r: Result<(), String>| crate::lokal("en", r).unwrap_err();
        assert_eq!(
            en(frei_waehlen_in(
                dir.path(),
                "api",
                "claude-haiku-5-5",
                "low"
            )),
            "The connections have not been set up yet."
        );
        Verbindungen::aus_alt(&Alt::default(), MIT_ABO)
            .speichere(dir.path())
            .unwrap();
        assert_eq!(
            en(vorbereiten_waehlen_in(
                dir.path(),
                "weg",
                "claude-haiku-5-5",
                "low"
            )),
            "This connection does not exist."
        );
        assert_eq!(
            en(fuer_id_aus(dir.path(), "weg").map(|_| ())),
            "The connection of this session no longer exists."
        );
        let ohne_key = tauri::async_runtime::block_on(crate::lokal_async("en", async {
            schluessel_testen(ART_API, " ".into(), None, None).await
        }));
        assert_eq!(ohne_key.unwrap_err(), "Please enter an API key first.");
        std::fs::write(dir.path().join(lern_core::verbindungen::DATEI), "{").unwrap();
        assert!(en(lade_aus(dir.path()).map(|_| ())).starts_with("The file with your connections"));
    }

    #[test]
    fn only_a_refused_renewal_asks_for_a_new_sign_in() {
        for e in [
            HttpFehler::Unberechtigt,
            HttpFehler::Anfrage {
                status: 400,
                meldung: "invalid_grant".into(),
            },
        ] {
            assert_eq!(erneuern_fehler(e), NEU_ANMELDEN);
        }
        for e in [
            HttpFehler::KeineVerbindung("dns".into()),
            HttpFehler::Netz("timeout".into()),
            HttpFehler::Server { status: 503 },
        ] {
            assert_ne!(erneuern_fehler(e), NEU_ANMELDEN);
        }
    }
    use lern_core::verbindungen::{
        elevenlabs_konto_fuer, google_konto_fuer, konto_fuer, openai_konto_fuer,
        openrouter_konto_fuer, DATEI as DATEI_NAME, STANDARD_KONTO,
    };

    #[test]
    fn before_the_first_write_both_tutors_take_the_key() {
        let dir = tempfile::tempdir().unwrap();
        let f = fuer_aus(dir.path(), Tutor::Frei).unwrap();
        assert_eq!(f.art, ART_API);
        assert_eq!(fuer_aus(dir.path(), Tutor::Gefuehrt).unwrap(), f);
        assert_eq!(
            bezeichnung(&f, &f.modelle.normal),
            "API-Schlüssel · Opus 5.5"
        );
        assert_eq!(
            modell_name(&f, &f.modelle.normal),
            "Claude Opus 5.5 · API-Schlüssel"
        );
    }

    #[test]
    fn a_kind_this_build_cannot_run_is_a_calm_sentence() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Verbindungen::aus_alt(&Alt::default(), true);
        v.verbindungen[1].art = "antigravity".into();
        v.tutoren.frei = Some("abo".into());
        v.speichere(dir.path()).unwrap();
        let e = fuer_aus(dir.path(), Tutor::Frei).unwrap_err();
        assert!(e.starts_with("„Claude-Abo“: Diese Art"), "{e}");
        v.tutoren.frei = None;
        v.speichere(dir.path()).unwrap();
        assert_eq!(
            fuer_aus(dir.path(), Tutor::Gefuehrt).unwrap_err(),
            lern_core::verbindungen::OHNE_VERBINDUNG
        );
    }

    #[test]
    fn fuer_schnell_aus_prefers_gefuehrt_and_falls_back_to_frei() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.verbindungen.push(Verbindung {
            id: "frei-only".into(),
            name: "OpenAI Frei".into(),
            art: ART_OPENAI_API.into(),
            modelle: lern_core::verbindungen::Modelle {
                normal: OPENAI_MODELLE[0].id.into(),
                schnell: OPENAI_MODELLE[1].id.into(),
                ..Default::default()
            },
            schluessel: Some(openai_konto_fuer("frei-only")),
            rest: BTreeMap::new(),
        });
        v.tutoren.frei = Some("frei-only".into());
        v.tutoren.gefuehrt = None;
        v.speichere(dir.path()).unwrap();

        // Only Frei configured -> falls back to Frei.
        assert_eq!(fuer_schnell_aus(dir.path()).unwrap().id, "frei-only");

        // Gefuehrt also configured -> prefers Gefuehrt over Frei.
        v.tutoren.gefuehrt = Some("api".into());
        v.speichere(dir.path()).unwrap();
        assert_eq!(fuer_schnell_aus(dir.path()).unwrap().id, "api");

        // Neither configured -> returns OHNE_VERBINDUNG.
        v.tutoren.frei = None;
        v.tutoren.gefuehrt = None;
        v.speichere(dir.path()).unwrap();
        assert_eq!(
            fuer_schnell_aus(dir.path()).unwrap_err(),
            lern_core::verbindungen::OHNE_VERBINDUNG
        );
    }

    #[test]
    fn the_subscription_exists_only_with_the_feature() {
        let mut v = Verbindungen::aus_alt(&Alt::default(), true);
        v.tutoren.frei = Some("abo".into());
        assert_eq!(pruefe(&v).is_ok(), MIT_ABO);
        assert_eq!(arten().len(), if MIT_ABO { 8 } else { 7 });
    }

    #[test]
    fn openai_is_offered_for_both_tutors_and_checked_against_gpt_models() {
        let dir = tempfile::tempdir().unwrap();
        let art_liste = arten();
        let openai = art_liste.iter().find(|a| a.art == ART_OPENAI_API).unwrap();
        assert_eq!(openai.name, "ChatGPT (API-Schlüssel)");
        assert_eq!(openai.modelle, OPENAI_MODELLE);

        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.verbindungen.push(Verbindung {
            id: "gpt".into(),
            name: "Mein ChatGPT".into(),
            art: ART_OPENAI_API.into(),
            modelle: lern_core::verbindungen::Modelle {
                normal: "gpt-6.1-sol".into(),
                schnell: "gpt-6-luna".into(),
                ..Default::default()
            },
            schluessel: Some(openai_konto_fuer("gpt")),
            rest: BTreeMap::new(),
        });
        v.tutoren.frei = Some("gpt".into());
        v.tutoren.gefuehrt = Some("gpt".into());
        assert!(pruefe(&v).is_ok());

        v.speichere(dir.path()).unwrap();
        assert_eq!(fuer_aus(dir.path(), Tutor::Frei).unwrap().id, "gpt");
        assert_eq!(fuer_aus(dir.path(), Tutor::Gefuehrt).unwrap().id, "gpt");

        assert_eq!(
            bezeichnung(&v.verbindungen[1], "gpt-6.1-sol"),
            "Mein ChatGPT · GPT-6.1 Sol (normal)"
        );

        // Anthropic model IDs must not pass for an OpenAI connection.
        v.verbindungen[1].modelle.normal = "claude-opus-5-5".into();
        assert!(pruefe(&v).is_err());
    }

    #[test]
    fn a_deleted_connection_takes_its_own_key_but_never_the_shared_one() {
        let vorher = {
            let mut v = Verbindungen::aus_alt(&Alt::default(), false);
            let mut zweite = v.verbindungen[0].clone();
            zweite.id = "zwei".into();
            zweite.schluessel = Some(konto_fuer("zwei"));
            v.verbindungen.push(zweite);
            v
        };
        let mut nachher = vorher.clone();
        nachher.verbindungen.clear();
        nachher.tutoren.frei = None;
        assert_eq!(weg_ohne_standard(&vorher, &nachher), [konto_fuer("zwei")]);
        assert!(!weg_ohne_standard(&vorher, &nachher).contains(&STANDARD_KONTO.to_string()));
        assert!(weg_ohne_standard(&vorher, &vorher).is_empty());
    }

    #[test]
    fn a_broken_file_keeps_the_tutors_calm_and_the_way_back_loses_nothing() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(DATEI_NAME), "{ von Hand kaputt").unwrap();
        assert_eq!(fuer_aus(dir.path(), Tutor::Frei).unwrap_err(), KAPUTT);
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 11, 11).unwrap();
        let name = neu_anlegen_in(dir.path(), &Alt::default(), tag).unwrap();
        assert_eq!(name, "verbindungen.kaputt-2026-11-11.json");
        assert_eq!(
            std::fs::read_to_string(dir.path().join(&name)).unwrap(),
            "{ von Hand kaputt"
        );
        assert_eq!(fuer_aus(dir.path(), Tutor::Frei).unwrap().id, "api");
    }

    #[test]
    fn fable_is_offered_and_priced() {
        assert!(MODELLE.iter().any(|m| m.id == "claude-fable-5-2"));
        assert_eq!(lern_core::ki::preis("claude-fable-5-2").aus, 40.0);
    }

    #[test]
    fn openai_abo_is_always_offered_without_key_and_for_both_tutors() {
        let dir = tempfile::tempdir().unwrap();
        let art_liste = arten();
        let abo = art_liste.iter().find(|a| a.art == ART_OPENAI_ABO).unwrap();
        assert_eq!(abo.name, "ChatGPT-Abo");
        assert_eq!(abo.modelle, OPENAI_MODELLE);

        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.verbindungen.push(Verbindung {
            id: "gpt-abo".into(),
            name: "Mein ChatGPT-Abo".into(),
            art: ART_OPENAI_ABO.into(),
            modelle: lern_core::verbindungen::Modelle {
                normal: "gpt-6.1-sol".into(),
                schnell: "gpt-6-luna".into(),
                ..Default::default()
            },
            schluessel: None,
            rest: BTreeMap::new(),
        });
        v.tutoren.frei = Some("gpt-abo".into());
        v.tutoren.gefuehrt = Some("gpt-abo".into());
        pruefe(&v).unwrap();

        v.speichere(dir.path()).unwrap();
        assert_eq!(fuer_aus(dir.path(), Tutor::Frei).unwrap().id, "gpt-abo");
        assert_eq!(fuer_aus(dir.path(), Tutor::Gefuehrt).unwrap().id, "gpt-abo");
    }

    #[test]
    fn google_is_offered_for_both_tutors_and_checked_against_gemini_models() {
        let dir = tempfile::tempdir().unwrap();
        let art_liste = arten();
        let gemini = art_liste.iter().find(|a| a.art == ART_GOOGLE_API).unwrap();
        assert_eq!(gemini.name, "Gemini (API-Schlüssel)");
        assert_eq!(gemini.modelle, GEMINI_MODELLE);

        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.verbindungen.push(Verbindung {
            id: "gem".into(),
            name: "Mein Gemini".into(),
            art: ART_GOOGLE_API.into(),
            modelle: lern_core::verbindungen::Modelle {
                normal: "gemini-4-argon".into(),
                schnell: "gemini-3.8-flash".into(),
                ..Default::default()
            },
            schluessel: Some(google_konto_fuer("gem")),
            rest: BTreeMap::new(),
        });
        v.tutoren.frei = Some("gem".into());
        v.tutoren.gefuehrt = Some("gem".into());
        pruefe(&v).unwrap();

        v.speichere(dir.path()).unwrap();
        assert_eq!(fuer_aus(dir.path(), Tutor::Frei).unwrap().id, "gem");
        assert_eq!(fuer_aus(dir.path(), Tutor::Gefuehrt).unwrap().id, "gem");

        assert_eq!(
            bezeichnung(&v.verbindungen[1], "gemini-4-argon"),
            "Mein Gemini · Gemini 4 Argon (normal)"
        );

        // Non-Gemini model IDs must not pass for a Google API connection.
        v.verbindungen[1].modelle.normal = "claude-opus-5-5".into();
        assert!(pruefe(&v).is_err());
    }

    #[test]
    fn guided_tutor_and_motor_accept_every_brain_connection_kind() {
        use lern_ki_http::Anbieter;

        let dir = tempfile::tempdir().unwrap();
        let faelle = [
            (
                "api",
                ART_API,
                "claude-opus-5-5",
                "claude-sonnet-5-5",
                Some(STANDARD_KONTO.into()),
                true,
            ),
            (
                "abo",
                ART_ABO,
                "claude-opus-5-5",
                "claude-sonnet-5-5",
                None,
                false,
            ),
            (
                "gem",
                ART_GOOGLE_API,
                "gemini-4-argon",
                "gemini-3.8-flash",
                Some(google_konto_fuer("gem")),
                true,
            ),
            (
                "gpt",
                ART_OPENAI_API,
                "gpt-6.1-sol",
                "gpt-6-luna",
                Some(openai_konto_fuer("gpt")),
                true,
            ),
            (
                "gpt-abo",
                ART_OPENAI_ABO,
                "gpt-6.1-sol",
                "gpt-6-luna",
                None,
                false,
            ),
        ];

        for (id, art, normal, schnell, schluessel, kostet) in faelle {
            let mut alle = Verbindungen::aus_alt(&Alt::default(), false);
            let verbindung = Verbindung {
                id: id.into(),
                name: format!("Test {art}"),
                art: art.into(),
                modelle: lern_core::verbindungen::Modelle {
                    normal: normal.into(),
                    schnell: schnell.into(),
                    ..Default::default()
                },
                schluessel,
                rest: BTreeMap::new(),
            };
            alle.verbindungen = vec![verbindung.clone()];
            alle.tutoren.frei = Some(id.into());
            alle.tutoren.gefuehrt = Some(id.into());

            if art == ART_ABO && !MIT_ABO {
                assert!(fuer_in(&alle, Tutor::Gefuehrt).is_err());
                continue;
            }

            let gewaehlt = fuer_in(&alle, Tutor::Gefuehrt).unwrap();
            assert_eq!(gewaehlt.art, art);

            #[cfg(feature = "abo-motor")]
            let abo = std::sync::Arc::new(crate::abo_motor::AboState::default());
            let motor = motor_aus_geheimnis(
                &gewaehlt,
                schnell.into(),
                "low",
                4096,
                Some("geheim".into()),
                dir.path(),
                #[cfg(feature = "abo-motor")]
                &abo,
            )
            .unwrap();
            assert_eq!(motor.modell_name(), schnell);
            assert_eq!(motor.kostet(), kostet);
        }

        // Voice connections remain refused for the guided tutor.
        let mut stimme = Verbindungen::aus_alt(&Alt::default(), false);
        stimme.verbindungen.push(Verbindung {
            id: "el".into(),
            name: "ElevenLabs".into(),
            art: ART_ELEVENLABS.into(),
            modelle: lern_core::verbindungen::Modelle::default(),
            schluessel: Some(elevenlabs_konto_fuer("el")),
            rest: BTreeMap::new(),
        });
        stimme.tutoren.gefuehrt = Some("el".into());
        assert!(fuer_in(&stimme, Tutor::Gefuehrt).is_err());
    }

    #[test]
    fn a_pick_for_one_lesson_runs_on_it_and_leaves_the_default() {
        let dir = tempfile::tempdir().unwrap();
        Verbindungen::aus_alt(&Alt::default(), MIT_ABO)
            .speichere(dir.path())
            .unwrap();
        vorbereiten_waehlen_in(dir.path(), "api", "claude-opus-5-5", "high").unwrap();
        let wahl = |modell: &str, aufwand: &str| LektionModell {
            verbindung: "api".into(),
            modell: modell.into(),
            aufwand: aufwand.into(),
        };

        let (v, m, a) =
            vorbereiten_einmal_aus(dir.path(), &wahl("claude-sonnet-5-5", "low")).unwrap();
        assert_eq!(
            (v.id.as_str(), m.as_str(), a.as_str()),
            ("api", "claude-sonnet-5-5", "low")
        );
        // The default of "Lektion vorbereiten" is untouched.
        let w = frei_wahl_aus(dir.path()).unwrap();
        assert_eq!(w.vorbereiten.unwrap().modell, "claude-opus-5-5");
        assert_eq!(w.vorbereiten_aufwand, "high");

        // Checked like the setting: no unknown model or effort slips through.
        assert!(vorbereiten_einmal_aus(dir.path(), &wahl("gpt-9", "low")).is_err());
        assert!(vorbereiten_einmal_aus(dir.path(), &wahl("claude-opus-5-5", "max")).is_err());
    }

    #[test]
    fn the_gear_offers_every_brain_model_once_and_stores_the_choice() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Verbindungen::aus_alt(&Alt::default(), MIT_ABO);
        v.verbindungen.push(Verbindung {
            id: "stimme".into(),
            name: "ElevenLabs".into(),
            art: ART_ELEVENLABS.into(),
            modelle: lern_core::verbindungen::Modelle::default(),
            schluessel: Some(elevenlabs_konto_fuer("stimme")),
            rest: BTreeMap::new(),
        });
        v.speichere(dir.path()).unwrap();

        let w = frei_wahl_aus(dir.path()).unwrap();
        let je = if MIT_ABO { 2 } else { 1 } * MODELLE.len();
        assert_eq!(w.modelle.len(), je);
        assert!(w.modelle.iter().all(|m| m.verbindung != "stimme"));
        assert_eq!(w.modelle[0].name, "Claude Opus 5.5 · API-Schlüssel");
        // Conversation defaults to `schnell` (Sonnet), preparation to `normal` (Opus).
        assert_eq!(w.gewaehlt.as_ref(), Some(&w.modelle[1]));
        assert_eq!(w.vorbereiten.as_ref(), Some(&w.modelle[0]));
        assert_eq!(w.aufwand, FREI_AUFWAND_AUTO);
        assert_eq!(w.vorbereiten_aufwand, LEHR_AUFWAND);

        frei_waehlen_in(dir.path(), "api", "claude-haiku-5-5", "low").unwrap();
        vorbereiten_waehlen_in(dir.path(), "api", "claude-fable-5-2", "high").unwrap();
        let w = frei_wahl_aus(dir.path()).unwrap();
        let g = w.gewaehlt.unwrap();
        let vorb = w.vorbereiten.unwrap();
        assert_eq!(
            (g.verbindung.as_str(), g.modell.as_str()),
            ("api", "claude-haiku-5-5")
        );
        assert_eq!(
            (vorb.verbindung.as_str(), vorb.modell.as_str()),
            ("api", "claude-fable-5-2")
        );
        assert_eq!(w.aufwand, "low");
        // Each thinking level on its own (0.8.18, "Denkstufe getrennt").
        assert_eq!(w.vorbereiten_aufwand, "high");
        assert_eq!(frei_aufwand_aus(dir.path()), "low");
        assert_eq!(vorbereiten_aufwand_aus(dir.path()), "high");
        assert_eq!(
            fuer_aus(dir.path(), Tutor::Frei).unwrap().modelle.schnell,
            "claude-haiku-5-5"
        );
        assert_eq!(
            fuer_aus(dir.path(), Tutor::Vorbereiten)
                .unwrap()
                .modelle
                .normal,
            "claude-fable-5-2"
        );

        // The voice and an effort the app does not know change nothing.
        assert!(frei_waehlen_in(dir.path(), "stimme", "claude-opus-5-5", "low").is_err());
        assert!(frei_waehlen_in(dir.path(), "api", "claude-opus-5-5", "max").is_err());
        assert!(vorbereiten_waehlen_in(dir.path(), "stimme", "claude-opus-5-5", "low").is_err());
        assert!(vorbereiten_waehlen_in(dir.path(), "api", "claude-opus-5-5", "max").is_err());
        assert!(vorbereiten_waehlen_in(dir.path(), "api", "claude-opus-5-5", "auto").is_err());
        assert_eq!(frei_aufwand_aus(dir.path()), "low");
        assert_eq!(vorbereiten_aufwand_aus(dir.path()), "high");
    }

    #[test]
    fn elevenlabs_is_stored_but_never_a_brain() {
        let el = arten()
            .into_iter()
            .find(|a| a.art == ART_ELEVENLABS)
            .expect("ElevenLabs muss als Art anlegbar sein");
        assert!(el.modelle.is_empty());
        let dir = tempfile::tempdir().unwrap();
        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.verbindungen.push(Verbindung {
            id: "stimme".into(),
            name: "ElevenLabs".into(),
            art: ART_ELEVENLABS.into(),
            modelle: lern_core::verbindungen::Modelle::default(),
            schluessel: Some(elevenlabs_konto_fuer("stimme")),
            rest: BTreeMap::new(),
        });
        pruefe(&v).unwrap();

        v.tutoren.frei = Some("stimme".into());
        assert!(pruefe(&v).is_err());
        // Written by hand: the tutor still refuses it.
        v.speichere(dir.path()).unwrap();
        assert!(fuer_aus(dir.path(), Tutor::Frei).is_err());
    }

    #[test]
    fn preparation_effort_is_independent_validated_and_defaults_to_medium() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(frei_aufwand_aus(dir.path()), FREI_AUFWAND_AUTO);
        assert_eq!(vorbereiten_aufwand_aus(dir.path()), LEHR_AUFWAND);

        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.tutoren.frei_aufwand = Some("low".into());
        v.tutoren.vorbereiten_aufwand = Some("high".into());
        pruefe(&v).unwrap();
        v.speichere(dir.path()).unwrap();

        assert_eq!(frei_aufwand_aus(dir.path()), "low");
        assert_eq!(vorbereiten_aufwand_aus(dir.path()), "high");

        // Unknown efforts are rejected on save and fall back to default when read.
        v.tutoren.vorbereiten_aufwand = Some("max".into());
        assert!(pruefe(&v).is_err());
        v.speichere(dir.path()).unwrap();
        assert_eq!(vorbereiten_aufwand_aus(dir.path()), LEHR_AUFWAND);

        // `auto` is only valid for live conversation, never for preparation.
        v.tutoren.vorbereiten_aufwand = Some(FREI_AUFWAND_AUTO.into());
        assert!(pruefe(&v).is_err());
        v.tutoren.vorbereiten_aufwand = None;
        v.tutoren.frei_aufwand = Some(FREI_AUFWAND_AUTO.into());
        pruefe(&v).unwrap();
        v.speichere(dir.path()).unwrap();
        assert_eq!(frei_aufwand_aus(dir.path()), FREI_AUFWAND_AUTO);

        v.tutoren.frei_aufwand = Some("max".into());
        assert!(pruefe(&v).is_err());
        v.speichere(dir.path()).unwrap();
        assert_eq!(frei_aufwand_aus(dir.path()), FREI_AUFWAND_AUTO);
    }

    #[test]
    fn openrouter_is_offered_and_supports_free_model_ids() {
        let dir = tempfile::tempdir().unwrap();
        let art_liste = arten();
        let or_art = art_liste.iter().find(|a| a.art == ART_OPENROUTER).unwrap();
        assert_eq!(or_art.name, "OpenRouter (API-Schlüssel)");
        assert_eq!(or_art.modelle, OPENROUTER_MODELLE);

        let mut v = Verbindungen::aus_alt(&Alt::default(), false);
        v.verbindungen.push(Verbindung {
            id: "or1".into(),
            name: "Mein OpenRouter".into(),
            art: ART_OPENROUTER.into(),
            modelle: lern_core::verbindungen::Modelle {
                normal: "anthropic/claude-sonnet-4".into(),
                schnell: "deepseek/deepseek-r1:free".into(),
                ..Default::default()
            },
            schluessel: Some(openrouter_konto_fuer("or1")),
            rest: BTreeMap::new(),
        });
        v.tutoren.frei = Some("or1".into());
        v.tutoren.gefuehrt = Some("or1".into());
        pruefe(&v).unwrap();
        v.speichere(dir.path()).unwrap();

        assert_eq!(fuer_aus(dir.path(), Tutor::Frei).unwrap().id, "or1");
        assert_eq!(fuer_aus(dir.path(), Tutor::Gefuehrt).unwrap().id, "or1");

        // Custom model ID appears in the tutor window gear picker.
        let wahl = frei_wahl_aus(dir.path()).unwrap();
        assert!(wahl
            .modelle
            .iter()
            .any(|m| m.verbindung == "or1" && m.modell == "deepseek/deepseek-r1:free"));
        assert_eq!(
            wahl.gewaehlt.as_ref().map(|m| m.modell.as_str()),
            Some("deepseek/deepseek-r1:free")
        );
        // Unlisted built-in OpenRouter presets are excluded from the picker.
        assert!(!wahl
            .modelle
            .iter()
            .any(|m| m.verbindung == "or1" && m.modell == "openai/gpt-4o"));

        // Explicit `auswahl` restricts the picker strictly to the user's chosen OpenRouter models.
        v.verbindungen[1].modelle.auswahl = vec![
            "anthropic/claude-sonnet-4".into(),
            "deepseek/deepseek-r1:free".into(),
            "meta-llama/llama-3.3-70b-instruct".into(),
        ];
        pruefe(&v).unwrap();
        v.speichere(dir.path()).unwrap();
        let wahl_auswahl = frei_wahl_aus(dir.path()).unwrap();
        let or_ids: Vec<&str> = wahl_auswahl
            .modelle
            .iter()
            .filter(|m| m.verbindung == "or1")
            .map(|m| m.modell.as_str())
            .collect();
        assert_eq!(
            or_ids,
            vec![
                "anthropic/claude-sonnet-4",
                "deepseek/deepseek-r1:free",
                "meta-llama/llama-3.3-70b-instruct",
            ]
        );

        #[cfg(feature = "abo-motor")]
        let abo = std::sync::Arc::new(crate::abo_motor::AboState::default());
        let motor = motor_aus_geheimnis(
            &v.verbindungen[1],
            "deepseek/deepseek-r1:free".into(),
            "medium",
            4096,
            Some("sk-or-v1-test".into()),
            dir.path(),
            #[cfg(feature = "abo-motor")]
            &abo,
        )
        .unwrap();
        assert_eq!(motor.modell_name(), "deepseek/deepseek-r1:free");
        assert!(motor.kostet());
    }

    #[test]
    fn sole_openrouter_resolves_for_all_roles_and_standard_tasks() {
        let dir = tempfile::tempdir().unwrap();
        let v = Verbindungen {
            schema: lern_core::verbindungen::SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "or1".into(),
                name: "OpenRouter".into(),
                art: ART_OPENROUTER.into(),
                modelle: lern_core::verbindungen::Modelle {
                    normal: OPENROUTER_MODELLE[0].id.into(),
                    schnell: OPENROUTER_MODELLE[1].id.into(),
                    ..Default::default()
                },
                schluessel: Some(openrouter_konto_fuer("or1")),
                rest: BTreeMap::new(),
            }],
            tutoren: lern_core::verbindungen::Tutoren {
                frei: Some("or1".into()),
                ..Default::default()
            },
            fallback: Default::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };
        pruefe(&v).unwrap();
        v.speichere(dir.path()).unwrap();

        for rolle in [Tutor::Frei, Tutor::Vorbereiten, Tutor::Gefuehrt] {
            assert_eq!(fuer_aus(dir.path(), rolle).unwrap().id, "or1");
            assert_eq!(
                standard_verbindung_aus(dir.path(), rolle).unwrap().id,
                "or1"
            );
        }
    }

    #[test]
    fn key_testen_validates_key_kind_and_openrouter_models_and_redacts_key() {
        assert_eq!(
            fehler_ohne_key("Fehler mit sk-or-v1-geheim drin".into(), "sk-or-v1-geheim"),
            "Fehler mit [Schlüssel ausgeblendet] drin"
        );
        assert_eq!(
            fehler_ohne_key("Der Schlüssel funktioniert.".into(), "sk-or-v1-geheim"),
            "Der Schlüssel funktioniert."
        );

        tauri::async_runtime::block_on(async {
            let leer = schluessel_testen(ART_OPENROUTER, "   ".into(), None, None)
                .await
                .unwrap_err();
            assert_eq!(leer, "Bitte zuerst einen Schlüssel eingeben.");

            let abo = schluessel_testen(ART_ABO, "sk-test".into(), None, None)
                .await
                .unwrap_err();
            assert_eq!(abo, "Diese Art von Verbindung nutzt keinen API-Schlüssel.");

            let openai_abo = schluessel_testen(ART_OPENAI_ABO, "sk-test".into(), None, None)
                .await
                .unwrap_err();
            assert_eq!(
                openai_abo,
                "Diese Art von Verbindung nutzt keinen API-Schlüssel."
            );

            let bad_normal = schluessel_testen(
                ART_OPENROUTER,
                "sk-or-v1-test".into(),
                Some("ohne-slash"),
                Some("openai/gpt-4o"),
            )
            .await
            .unwrap_err();
            assert_eq!(bad_normal, HttpFehler::ModellUnbekannt.to_string());

            let bad_schnell = schluessel_testen(
                ART_OPENROUTER,
                "sk-or-v1-test".into(),
                Some("anthropic/claude-sonnet-4"),
                Some("auch-falsch"),
            )
            .await
            .unwrap_err();
            assert_eq!(bad_schnell, HttpFehler::ModellUnbekannt.to_string());

            let fehlendes_modell =
                schluessel_testen(ART_OPENROUTER, "sk-or-v1-test".into(), None, None)
                    .await
                    .unwrap_err();
            assert_eq!(fehlendes_modell, HttpFehler::ModellUnbekannt.to_string());
        });
    }

    #[test]
    fn elevenlabs_verbindung_testen_retries_keychain_and_updates_known_status() {
        let mut daten = Verbindungen::aus_alt(&Alt::default(), false);
        let el = Verbindung {
            id: "v4".into(),
            name: "ElevenLabs".into(),
            art: ART_ELEVENLABS.into(),
            modelle: lern_core::verbindungen::Modelle {
                normal: String::new(),
                schnell: String::new(),
                ..Default::default()
            },
            schluessel: Some(elevenlabs_konto_fuer("v4")),
            rest: BTreeMap::new(),
        };
        daten.verbindungen.push(el.clone());

        let mut known = BTreeMap::<String, bool>::new();
        assert_eq!(
            schluessel_da_aus(&daten, |k| known.get(k).copied()),
            BTreeMap::new()
        );

        tauri::async_runtime::block_on(async {
            // 1) Key exists: explicit test passes `retry = true`, populates known=true, checks ElevenLabs.
            let mut saw_retry = false;
            let mut saw_art = String::new();
            let ok = api_verbindung_testen(
                &el,
                |v, retry| {
                    saw_retry = retry;
                    known.insert(v.schluessel.unwrap(), true);
                    std::future::ready(Ok(Some("el-test-key".into())))
                },
                |art, key, _, _| {
                    saw_art = art;
                    assert_eq!(key, "el-test-key");
                    std::future::ready(Ok("Der Schlüssel funktioniert.".into()))
                },
            )
            .await
            .unwrap();
            assert!(saw_retry);
            assert_eq!(saw_art, ART_ELEVENLABS);
            assert_eq!(ok, "Der Schlüssel funktioniert.");
            assert_eq!(
                schluessel_da_aus(&daten, |k| known.get(k).copied()).get("v4"),
                Some(&true)
            );

            // 2) Key missing: records known=false and skips remote check.
            known.clear();
            let mut pruefe_called = false;
            let missing = api_verbindung_testen(
                &el,
                |v, retry| {
                    assert!(retry);
                    known.insert(v.schluessel.unwrap(), false);
                    std::future::ready(Ok(None))
                },
                |_, _, _, _| {
                    pruefe_called = true;
                    std::future::ready(Ok(String::new()))
                },
            )
            .await
            .unwrap_err();
            assert!(!pruefe_called);
            assert_eq!(
                missing,
                "Für diese Verbindung liegt kein Schlüssel im Schlüsselbund."
            );
            assert_eq!(
                schluessel_da_aus(&daten, |k| known.get(k).copied()).get("v4"),
                Some(&false)
            );

            // 3) Provider error is returned verbatim while key presence stays known=true.
            known.clear();
            let rejected = api_verbindung_testen(
                &el,
                |v, _| {
                    known.insert(v.schluessel.unwrap(), true);
                    std::future::ready(Ok(Some("el-bad-key".into())))
                },
                |_, _, _, _| std::future::ready(Err("Der API-Schlüssel wurde abgelehnt.".into())),
            )
            .await
            .unwrap_err();
            assert_eq!(rejected, "Der API-Schlüssel wurde abgelehnt.");
            assert_eq!(
                schluessel_da_aus(&daten, |k| known.get(k).copied()).get("v4"),
                Some(&true)
            );
        });
    }

    #[test]
    fn frei_wahl_aus_exposes_unified_metadata_custom_openrouter_and_legacy_models() {
        let dir = tempfile::tempdir().unwrap();
        let mut verbindungen = vec![
            Verbindung {
                id: "api".into(),
                name: "Anthropic".into(),
                art: ART_API.into(),
                modelle: lern_core::verbindungen::Modelle {
                    normal: "claude-legacy-custom".into(),
                    schnell: "claude-sonnet-5-5".into(),
                    auswahl: Vec::new(),
                    rest: BTreeMap::new(),
                },
                schluessel: Some("anthropic-api-key".into()),
                rest: BTreeMap::new(),
            },
            Verbindung {
                id: "or1".into(),
                name: "OpenRouter".into(),
                art: ART_OPENROUTER.into(),
                modelle: lern_core::verbindungen::Modelle {
                    normal: "anthropic/claude-sonnet-4".into(),
                    schnell: "deepseek/deepseek-r1:free".into(),
                    auswahl: vec![
                        "anthropic/claude-sonnet-4".into(),
                        "deepseek/deepseek-r1:free".into(),
                        "meta-llama/llama-3.3-70b-instruct".into(),
                    ],
                    rest: BTreeMap::new(),
                },
                schluessel: Some("openrouter-api-key-or1".into()),
                rest: BTreeMap::new(),
            },
            Verbindung {
                id: "voice".into(),
                name: "ElevenLabs".into(),
                art: ART_ELEVENLABS.into(),
                modelle: lern_core::verbindungen::Modelle {
                    normal: String::new(),
                    schnell: String::new(),
                    auswahl: Vec::new(),
                    rest: BTreeMap::new(),
                },
                schluessel: Some("elevenlabs-api-key-voice".into()),
                rest: BTreeMap::new(),
            },
        ];
        if MIT_ABO {
            verbindungen.push(Verbindung {
                id: "abo".into(),
                name: "Claude-Abo".into(),
                art: ART_ABO.into(),
                modelle: lern_core::verbindungen::Modelle::default(),
                schluessel: None,
                rest: BTreeMap::new(),
            });
        }
        let daten = Verbindungen {
            schema: lern_core::verbindungen::SCHEMA.into(),
            verbindungen,
            tutoren: lern_core::verbindungen::Tutoren {
                frei: Some("api".into()),
                vorbereiten: Some("or1".into()),
                gefuehrt: Some("or1".into()),
                ..Default::default()
            },
            fallback: Default::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };
        daten.speichere(dir.path()).unwrap();

        let wahl = frei_wahl_aus(dir.path()).unwrap();
        // Voice-only never appears.
        assert!(!wahl.modelle.iter().any(|m| m.verbindung == "voice"));
        // Legacy custom ID on Anthropic stays visible as saved value, but marked `veraltet`.
        let legacy = wahl
            .modelle
            .iter()
            .find(|m| m.verbindung == "api" && m.modell == "claude-legacy-custom")
            .unwrap();
        assert_eq!(legacy.art, ART_API);
        assert_eq!(legacy.verbindung_name, "Anthropic");
        assert_eq!(legacy.modell_name, "claude-legacy-custom");
        assert!(legacy.kostenpflichtig);
        assert!(legacy.veraltet);
        let aktuell = wahl
            .modelle
            .iter()
            .find(|m| m.verbindung == "api" && m.modell == "claude-sonnet-5-5")
            .unwrap();
        assert!(!aktuell.veraltet);
        // OpenRouter respects its configured allow-list (including custom IDs, excluding unselected presets).
        let or_ids: Vec<&str> = wahl
            .modelle
            .iter()
            .filter(|m| m.verbindung == "or1")
            .map(|m| m.modell.as_str())
            .collect();
        assert_eq!(
            or_ids,
            [
                "anthropic/claude-sonnet-4",
                "deepseek/deepseek-r1:free",
                "meta-llama/llama-3.3-70b-instruct",
            ]
        );
        // Guided default is exposed directly.
        assert_eq!(
            wahl.gefuehrt
                .as_ref()
                .map(|m| (m.verbindung.as_str(), m.modell.as_str())),
            Some(("or1", "anthropic/claude-sonnet-4"))
        );
        if MIT_ABO {
            let abo = wahl.modelle.iter().find(|m| m.verbindung == "abo").unwrap();
            assert!(!abo.kostenpflichtig);
        }

        // Per-session validation accepts a model on a shared connection without changing `verbindungen.json`.
        let vorher = std::fs::read_to_string(dir.path().join("verbindungen.json")).unwrap();
        let v = gefuehrt_einmal_aus(dir.path(), "or1", "deepseek/deepseek-r1:free").unwrap();
        assert_eq!(v.id, "or1");
        assert!(gefuehrt_einmal_aus(dir.path(), "api", "claude-legacy-custom").is_err());
        assert!(gefuehrt_einmal_aus(dir.path(), "voice", "x").is_err());
        let nachher = std::fs::read_to_string(dir.path().join("verbindungen.json")).unwrap();
        assert_eq!(vorher, nachher);
        let nach = frei_wahl_aus(dir.path()).unwrap();
        assert_eq!(
            nach.vorbereiten
                .as_ref()
                .map(|m| (m.verbindung.as_str(), m.modell.as_str())),
            Some(("or1", "anthropic/claude-sonnet-4"))
        );
        assert_eq!(
            nach.gefuehrt
                .as_ref()
                .map(|m| (m.verbindung.as_str(), m.modell.as_str())),
            Some(("or1", "anthropic/claude-sonnet-4"))
        );
    }

    fn live(ids: &[&str]) -> Vec<LiveModell> {
        ids.iter()
            .map(|id| LiveModell {
                id: (*id).into(),
                name: format!("Name {id}"),
            })
            .collect()
    }

    #[test]
    fn fetched_models_join_after_the_built_in_ones_and_openrouter_keeps_its_allow_list() {
        let mut cache = ModellCache::default();
        cache.setze(ART_API, 1, live(&["claude-opus-5-5", "claude-neu-9"]));
        cache.setze(ART_OPENAI_API, 1, live(&["gpt-neu"]));
        cache.setze(ART_OPENROUTER, 1, live(&["x-ai/grok-9"]));
        let liste = arten_mit(&cache);
        let art = |a: &str| liste.iter().find(|x| x.art == a).unwrap();

        // A built-in ID is not offered twice; the subscription takes its API's list.
        assert_eq!(art(ART_API).live, live(&["claude-neu-9"]));
        assert_eq!(art(ART_OPENAI_ABO).live, live(&["gpt-neu"]));
        assert!(art(ART_GOOGLE_API).live.is_empty());
        assert!(art(ART_API).ids().any(|i| i == "claude-neu-9"));
        assert!(art(ART_API).ids().any(|i| i == "claude-sonnet-5-5"));
        // Fetched models pass the guided tutor and the subscription checks; the OpenRouter
        // catalog does not (#1141).
        assert!(waehlbar_in(&liste, "claude-neu-9"));
        assert!(waehlbar_in(&liste, "gpt-neu"));
        assert!(!waehlbar_in(&liste, "x-ai/grok-9"));
        assert!(!waehlbar_in(&liste, "gibt-es-nicht"));
        assert!(kennt_in(&liste, ART_OPENAI_ABO, "gpt-neu"));
        assert!(!kennt_in(&liste, ART_GOOGLE_API, "gpt-neu"));
        if MIT_ABO {
            assert!(kennt_in(&liste, ART_ABO, "claude-neu-9"));
        }
        // Without a cache: the built-in lists alone.
        assert!(arten_mit(&ModellCache::default())
            .iter()
            .all(|a| a.live.is_empty()));

        let mut api = Verbindungen::aus_alt(&Alt::default(), false).verbindungen[0].clone();
        api.modelle.normal = "claude-gespeichert-alt".into();
        let m = modelle_in(&liste, &api);
        let ids: Vec<&str> = m.iter().map(|m| m.modell.as_str()).collect();
        let n = MODELLE.len();
        assert_eq!(&ids[..n], MODELLE.iter().map(|m| m.id).collect::<Vec<_>>());
        assert_eq!(&ids[n..], ["claude-neu-9", "claude-gespeichert-alt"]);
        assert_eq!(m[n].modell_name, "Name claude-neu-9");
        assert!(!m[n].veraltet);
        // A saved model the provider no longer lists never disappears.
        assert!(m[n + 1].veraltet);

        let mut or = api.clone();
        or.art = ART_OPENROUTER.into();
        or.modelle.normal = "x-ai/grok-9".into();
        or.modelle.schnell = "x-ai/grok-9".into();
        let m = modelle_in(&liste, &or);
        assert_eq!(m.len(), 1, "only the allow-list, never the whole catalog");
        assert_eq!(m[0].modell_name, "Name x-ai/grok-9");
    }

    #[test]
    fn refresh_fetches_old_lists_only_and_keeps_the_last_good_one_on_failure() {
        let dir = tempfile::tempdir().unwrap();
        let mut daten = Verbindungen::aus_alt(&Alt::default(), false);
        for (id, art) in [("gpt", ART_OPENAI_API), ("gem", ART_GOOGLE_API)] {
            let mut v = daten.verbindungen[0].clone();
            v.id = id.into();
            v.art = art.into();
            daten.verbindungen.push(v);
        }
        daten.speichere(dir.path()).unwrap();

        let lauf = |jetzt: i64, erzwingen: bool, api_ok: bool| {
            let mut gefragt = Vec::new();
            let (abruf, cache) = tauri::async_runtime::block_on(aktualisieren_in(
                dir.path(),
                jetzt,
                erzwingen,
                |v| {
                    gefragt.push(v.art.clone());
                    std::future::ready(match v.art.as_str() {
                        ART_API if api_ok => Ok(live(&["claude-neu-9"])),
                        ART_GOOGLE_API => Ok(Vec::new()),
                        _ => Err("Keine Verbindung zum KI-Dienst.".to_string()),
                    })
                },
            ));
            (abruf, cache, gefragt)
        };

        let (abruf, cache, gefragt) = lauf(1_000, false, true);
        assert_eq!(gefragt, [ART_API, ART_OPENAI_API, ART_GOOGLE_API]);
        assert!(abruf.geaendert);
        assert_eq!(abruf.abgerufen, Some(1_000));
        assert_eq!(
            abruf.fehler,
            [
                "OpenAI: Keine Verbindung zum KI-Dienst.",
                "Gemini: Der Anbieter hat keine Modelle gemeldet.",
            ]
        );
        assert_eq!(cache.modelle(ART_API), live(&["claude-neu-9"]));
        assert_eq!(ModellCache::lade(dir.path()), cache);

        // Within a day only what is missing is asked again.
        let (abruf, _, gefragt) = lauf(2_000, false, true);
        assert_eq!(gefragt, [ART_OPENAI_API, ART_GOOGLE_API]);
        assert!(!abruf.geaendert);

        // Forced and offline: the last good list stays, on disk too.
        let (abruf, cache, gefragt) = lauf(3_000, true, false);
        assert_eq!(gefragt, [ART_API, ART_OPENAI_API, ART_GOOGLE_API]);
        assert_eq!(abruf.fehler.len(), 3);
        assert_eq!(cache.modelle(ART_API), live(&["claude-neu-9"]));
        assert_eq!(abruf.abgerufen, Some(1_000));
        assert_eq!(
            ModellCache::lade(dir.path()).modelle(ART_API),
            live(&["claude-neu-9"])
        );
    }

    #[test]
    fn abruf_fehlertext_is_calm_german_without_raw_reqwest_text_and_redacts_key() {
        assert_eq!(
            abruf_fehlertext(
                HttpFehler::KeineVerbindung("error sending request".into()),
                "sk-geheim",
            ),
            "Anbieter nicht erreichbar."
        );
        assert_eq!(
            abruf_fehlertext(
                HttpFehler::Netz("Zeitüberschreitung beim Abruf.".into()),
                "sk-geheim",
            ),
            "Zeitüberschreitung beim Abruf."
        );
        assert_eq!(
            abruf_fehlertext(HttpFehler::Netz(String::new()), "sk-geheim"),
            "Die Modellliste konnte nicht abgerufen werden."
        );
        assert_eq!(
            abruf_fehlertext(
                HttpFehler::Anfrage {
                    status: 400,
                    meldung: "mit sk-geheim drin".into(),
                },
                "sk-geheim",
            ),
            "Die Anfrage wurde abgelehnt (400): mit [Schlüssel ausgeblendet] drin"
        );
    }

    #[test]
    fn refresh_with_only_subscription_queries_no_provider() {
        let dir = tempfile::tempdir().unwrap();
        let daten = Verbindungen {
            schema: lern_core::verbindungen::SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "gpt-abo".into(),
                name: "ChatGPT-Abo".into(),
                art: ART_OPENAI_ABO.into(),
                modelle: lern_core::verbindungen::Modelle {
                    normal: "gpt-6.1-sol".into(),
                    schnell: "gpt-6-luna".into(),
                    ..Default::default()
                },
                schluessel: None,
                rest: BTreeMap::new(),
            }],
            tutoren: lern_core::verbindungen::Tutoren {
                frei: Some("gpt-abo".into()),
                ..Default::default()
            },
            fallback: Default::default(),
            decision_router: None,
            rest: BTreeMap::new(),
        };
        daten.speichere(dir.path()).unwrap();

        let mut gefragt = Vec::new();
        let (abruf, _) =
            tauri::async_runtime::block_on(aktualisieren_in(dir.path(), 1_000, true, |v| {
                gefragt.push(v.art);
                std::future::ready(Ok(Vec::new()))
            }));
        assert!(gefragt.is_empty());
        assert_eq!(abruf.abgerufen, None);
        assert!(!abruf.geaendert);
        assert!(abruf.fehler.is_empty());
    }

    fn heim(adresse: &str, schluessel: bool) -> Verbindung {
        let mut v: Verbindung = serde_json::from_value(serde_json::json!({
            "id": "heim", "name": "Ollama", "art": ART_EIGENER_SERVER, "adresse": adresse,
            "modelle": {"normal": "qwen3:8b", "schnell": "llama3.2:3b",
                "auswahl": ["qwen3:8b", "llama3.2:3b"]},
        }))
        .unwrap();
        if schluessel {
            v.schluessel = Some(lern_core::verbindungen::eigener_server_konto_fuer("heim"));
        }
        v
    }

    fn mit_heim(adresse: &str, schluessel: bool) -> Verbindungen {
        let mut alle = Verbindungen::aus_alt(&Alt::default(), false);
        alle.verbindungen.push(heim(adresse, schluessel));
        alle
    }

    #[test]
    fn an_own_server_is_offered_everywhere_a_brain_is() {
        let dir = tempfile::tempdir().unwrap();
        let alle = mit_heim("http://localhost:11434", false);
        pruefe(&alle).unwrap();
        alle.speichere(dir.path()).unwrap();
        let wahl = frei_wahl_aus(dir.path()).unwrap();
        let eigene: Vec<_> = wahl
            .modelle
            .iter()
            .filter(|m| m.art == ART_EIGENER_SERVER)
            .map(|m| (m.modell.as_str(), m.kostenpflichtig, m.veraltet))
            .collect();
        assert_eq!(
            eigene,
            [("qwen3:8b", false, false), ("llama3.2:3b", false, false)]
        );
        frei_waehlen_in(dir.path(), "heim", "qwen3:8b", "auto").unwrap();
        vorbereiten_waehlen_in(dir.path(), "heim", "llama3.2:3b", "low").unwrap();
        assert!(frei_waehlen_in(dir.path(), "heim", "gibt-es-nicht", "auto").is_err());
        gefuehrt_einmal_aus(dir.path(), "heim", "qwen3:8b").unwrap();
        assert!(eigener_server_hat(dir.path(), "qwen3:8b"));
        for t in [Tutor::Frei, Tutor::Vorbereiten] {
            let (bereit, _, kostet) = standard_verbindung_bereit_aus(dir.path(), t);
            assert!(bereit && !kostet);
        }
        let v = fuer_aus(dir.path(), Tutor::Frei).unwrap();
        let k = tauri::async_runtime::block_on(key(&v, false)).unwrap();
        assert_eq!(k.as_deref(), Some(""), "no key is not a missing key");
        assert_eq!(crate::tutor::gesendeter_aufwand(&v, "high"), "");
        assert!(tauri::async_runtime::block_on(eigener_client(&v, "m".into(), 1, false)).is_ok());
    }

    #[test]
    fn only_checked_addresses_are_stored_and_public_http_never_with_a_key() {
        pruefe(&mit_heim("http://192.168.1.5:11434", true)).unwrap();
        pruefe(&mit_heim("http://modelle.example.com", false)).unwrap();
        for (adresse, schluessel) in [
            ("http://modelle.example.com", true),
            ("http://u:p@localhost:11434", false),
            ("file:///etc/passwd", false),
            ("", false),
        ] {
            assert!(pruefe(&mit_heim(adresse, schluessel)).is_err(), "{adresse}");
        }
        assert_eq!(
            server_offen_aus(&mit_heim("http://modelle.example.com", false)),
            ["heim"]
        );
        assert!(server_offen_aus(&mit_heim("http://nas:11434", false)).is_empty());
    }

    #[test]
    fn the_stored_key_goes_only_to_its_own_address() {
        let alt = mit_heim("http://nas:11434", true);
        assert!(adresse_gewechselt(&alt, &alt).is_empty());
        assert_eq!(
            adresse_gewechselt(&alt, &mit_heim("http://anderer:11434", true)),
            ["eigener-server-key-heim"]
        );

        // Another address is asked without touching the keychain at all.
        tauri::async_runtime::block_on(async {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}", l.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let mut kopf = Vec::new();
                for _ in 0..2 {
                    use std::io::{Read, Write};
                    let (mut s, _) = l.accept().unwrap();
                    let mut puffer = [0u8; 4096];
                    let n = s.read(&mut puffer).unwrap();
                    kopf.push(String::from_utf8_lossy(&puffer[..n]).to_lowercase());
                    let b = r#"{"object":"list","data":[{"id":"m"}]}"#;
                    write!(
                        s,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}",
                        b.len()
                    )
                    .unwrap();
                }
                kopf
            });
            let fremd = server_pruefen_mit(
                &url,
                None,
                Some(heim("http://nas:11434", true)),
                |_| async { panic!("key read for another address") },
            )
            .await
            .unwrap();
            assert_eq!((fremd.modelle, fremd.offen), (vec!["m".to_string()], false));
            server_pruefen_mit(
                &format!("{url}/v1/"),
                None,
                Some(heim(&url, true)),
                |_| async { Ok(Some("geheim-1".into())) },
            )
            .await
            .unwrap();
            let kopf = server.join().unwrap();
            assert!(!kopf[0].contains("authorization"));
            assert!(kopf[1].contains("authorization: bearer geheim-1"));
        });
    }

    #[test]
    fn nothing_meant_for_the_own_server_switches_to_a_provider() {
        let dir = tempfile::tempdir().unwrap();
        let mut alle = mit_heim("http://localhost:11434", true);
        alle.tutoren.frei = Some("heim".into());
        alle.fallback.kostenpflichtig_erlauben = true;
        alle.speichere(dir.path()).unwrap();
        let erg = ausweichen_mit_kostenschutz_aus(
            dir.path(),
            &["heim"],
            &Default::default(),
            chrono::Local::now().fixed_offset(),
            Default::default(),
        );
        assert_eq!((erg.verbindung, erg.kostenschutz), (None, None));
        // Also without its key: the error is said, the standard key does not step in.
        assert_eq!(
            standard_verbindung_aus(dir.path(), Tutor::Frei).unwrap().id,
            "heim"
        );
    }

    #[test]
    fn an_own_server_in_use_cannot_be_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let mut alle = mit_heim("http://localhost:11434", false);
        let speichern = |vorher: &Verbindungen, nachher: &Verbindungen| {
            vorher.speichere(dir.path()).unwrap();
            speichern_pruefen(vorher, nachher)?;
            nachher.speichere(dir.path()).map_err(|e| e.to_string())
        };
        let ohne = |v: &Verbindungen| {
            let mut n = v.clone();
            n.verbindungen.retain(|x| x.id != "heim");
            for t in [
                &mut n.tutoren.frei,
                &mut n.tutoren.vorbereiten,
                &mut n.tutoren.gefuehrt,
            ] {
                if t.as_deref() == Some("heim") {
                    *t = None;
                }
            }
            n
        };
        for (frei, vorbereiten, gefuehrt, wo) in [
            (
                "heim",
                None,
                None,
                "den freien Tutor, die Vorbereitung und den geführten Tutor",
            ),
            ("heim", Some("api"), Some("api"), "den freien Tutor"),
            (
                "heim",
                None,
                Some("api"),
                "den freien Tutor und die Vorbereitung",
            ),
            ("api", Some("heim"), None, "die Vorbereitung"),
            ("api", None, Some("heim"), "den geführten Tutor"),
        ] {
            alle.tutoren.frei = Some(frei.into());
            alle.tutoren.vorbereiten = vorbereiten.map(Into::into);
            alle.tutoren.gefuehrt = gefuehrt.map(Into::into);
            let fehler = speichern(&alle, &ohne(&alle)).unwrap_err();
            assert!(fehler.contains(&format!("für {wo}.")), "{fehler}");
            // Nothing of it reaches the provider: the tasks still run on the own server.
            for t in [Tutor::Frei, Tutor::Vorbereiten, Tutor::Gefuehrt] {
                assert_eq!(
                    standard_verbindung_aus(dir.path(), t).unwrap().id,
                    alle.fuer(t).unwrap().id
                );
            }
        }
        // The same ID under another kind is a deletion, too.
        let mut anders = alle.clone();
        anders.verbindungen[1].art = ART_API.into();
        assert!(speichern(&alle, &anders).is_err());

        // Free again, it goes; and a provider's connection goes as before, in use or not.
        alle.tutoren.gefuehrt = None;
        speichern(&alle, &ohne(&alle)).unwrap();
        let mut api_weg = alle.clone();
        api_weg.verbindungen.retain(|v| v.id == "heim");
        api_weg.tutoren.frei = Some("heim".into());
        speichern(&alle, &api_weg).unwrap();
        // The only brain left goes at once: there is nowhere its work could move to.
        let leer = ohne(&api_weg);
        assert!(leer.verbindungen.is_empty());
        speichern(&api_weg, &leer).unwrap();
        for t in [Tutor::Frei, Tutor::Vorbereiten, Tutor::Gefuehrt] {
            assert!(standard_verbindung_aus(dir.path(), t).is_err());
        }
    }
}
