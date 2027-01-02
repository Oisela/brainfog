//! Tutor panel (T5): thin commands over `lern_ki_http::TutorPanel`.
//!
//! API keys live in the system keychain and are read only for provider calls.
//! The UI sees only what is already known about their presence.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

use lern_core::ausblick::ProbePlan;
use lern_core::blatt::vorschau::BlattPlan;
use lern_core::gefuehrt::{
    self, FreiChat, Start, TutorAktion, TutorAnsicht, TutorFortschritt, TutorGehirnbild,
    TutorModus, TutorSitzung, TutorSitzungZeile, TutorTreffer, Zugart,
};
use lern_core::ki::{self, Budgetstand};
use lern_core::kiprobe;
use lern_core::korrektur::{self, KorrekturVorschlag};
use lern_core::lernen::GeteilteSitzung;
use lern_core::modellmeldung::{melde, Modellmeldung};
use lern_core::quelltext::{self, QuelleZeile, SeitenText};
use lern_core::wobinich;
use lern_core::Id;
use lern_ki_http::{
    gefuehrter_zug, korrektur_hoechstkosten, korrektur_vorschlagen, probe_erzeugen,
    probe_hoechstkosten, wahl_gueltig, GefuehrtAntwort, KorrekturErgebnis, PanelAntwort,
    PanelStand, ProbeErzeugt, TutorPanel, AUFWAENDE, GEMINI_MODELLE, KORREKTUR_MAX_TOKENS,
    LEHR_AUFWAND, LEHR_MAX_TOKENS, LEHR_MODELL, MODELLE, NEU_ANMELDEN, OHNE_KEY, OPENAI_MODELLE,
    OPENROUTER_MODELLE, PROBE_MAX_TOKENS, STANDARD_MAX_TOKENS,
};
use lern_mcp::tutor::Vorhaben;
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{Manager, State};

use crate::verbindungen::{self, bezeichnung};
use crate::{aktueller_vault, AppState};
use lern_core::verbindungen::{
    Tutor, Verbindung, ART_ABO, ART_EIGENER_SERVER, ART_OPENAI_ABO, ART_OPENROUTER,
};

const DIENST: &str = "lernplattform";
/// Keychain service of test runs: they must never read, replace or delete the real key.
const DIENST_TEST: &str = "lernplattform-test";
const KONTO: &str = lern_core::verbindungen::STANDARD_KONTO;

/// Correction, generated exams, sheets and the lesson panel read the key of the standard API
/// connection (`anthropic-api-key`), whichever connection the tutors take.
pub(crate) const OHNE_STANDARD_KEY: &str = "Ohne Schlüssel in der Standard-API-Verbindung bleibt das hier still. Du hinterlegst ihn unter Einstellungen › Verbindungen.";

/// The panel's "no key" said for the standard connection; any other reason stays as it is.
fn standard_grund(grund: Option<String>) -> Option<String> {
    grund.map(|g| {
        if g == OHNE_KEY {
            OHNE_STANDARD_KEY.into()
        } else {
            g
        }
    })
}

/// Why something is not ready, in the language of the window.
pub(crate) fn grund_lokal(state: &AppState, grund: Option<String>) -> Option<String> {
    grund.map(|g| crate::uebersetze(crate::aktuelle_sprache(state), g))
}

/// RAII guard for the dedicated background preprocessing slot on [`TutorState`].
pub(crate) struct HintergrundBelegt<'a>(&'a AtomicBool);

impl Drop for HintergrundBelegt<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Debug, Default)]
pub struct TutorState {
    pub(crate) panel: TutorPanel,
    /// Dedicated slot for Cortex background preprocessing so it never blocks `panel`.
    pub(crate) hintergrund_aktiv: AtomicBool,
    /// Cancels running Cortex background preprocessing on vault switch, restore, or shutdown.
    pub(crate) hintergrund_abbruch: tokio::sync::watch::Sender<()>,
    /// The running free chat. Its exchanges are in the log, this is only which one is open.
    pub(crate) frei: Mutex<FreiChat>,
    /// Goes up when the chat is left, so an answer still on its way cannot land in the next one.
    pub(crate) frei_stand: AtomicU64,
    /// Held by the free question in flight (0.6, K3). Inside: `(frei_stand, question)` that got no
    /// answer, for a question in between in the same chat.
    pub(crate) frei_runde: tokio::sync::Mutex<Option<(u64, String)>>,
    /// Ends the free question in flight, whatever it runs on.
    pub(crate) frei_abbruch: tokio::sync::watch::Sender<()>,
    /// Writes that wait for a click, by their ID.
    pub(crate) wartend: Mutex<BTreeMap<String, Vorhaben>>,
    /// Sheets that were read and wait for their click, with what the preview does not show.
    pub(crate) blaetter: Mutex<BTreeMap<String, BlattPlan>>,
    /// Board where the tutor just proposed a new plan over a running lesson/exercise (Z4-K,
    /// item 5): hides the old plan from `tutor_lektion_stand` until accepted or rejected, without
    /// ending it in the log prematurely.
    pub(crate) vorschlag_brett: Mutex<Option<String>>,
    /// The running `claude` of the subscription engine and its session.
    #[cfg(feature = "abo-motor")]
    pub(crate) abo: std::sync::Arc<crate::abo_motor::AboState>,
    /// Monotonic heartbeat counter bumped on stream events and tool calls (#3090).
    pub(crate) aktivitaet: std::sync::Arc<AtomicU64>,
}

impl TutorState {
    pub fn vergiss(&self) {
        self.panel.vergiss();
        self.vergiss_frei();
    }

    /// Claims the dedicated background preprocessing slot without touching `panel`.
    pub(crate) fn hintergrund_belege(&self) -> Option<HintergrundBelegt<'_>> {
        self.hintergrund_aktiv
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| HintergrundBelegt(&self.hintergrund_aktiv))
    }

    /// Cancels running background preprocessing tasks (vault switch, restore, or shutdown).
    pub(crate) fn hintergrund_abbrechen(&self) {
        self.hintergrund_abbruch.send_replace(());
    }

    /// Marks stream or tool progress so inactivity timeouts reset while the model is working (#3090).
    pub(crate) fn melde_aktivitaet(&self) {
        self.aktivitaet.fetch_add(1, Ordering::Relaxed);
    }

    /// "Abbrechen" and a question in between: the free question in flight ends at once.
    pub fn frei_abbrechen(&self) {
        self.frei_abbruch.send_replace(());
        #[cfg(feature = "abo-motor")]
        self.abo.abbrechen();
    }

    /// Nothing of one vault may wait for a click in another.
    pub fn vergiss_frei(&self) {
        self.frei_stand.fetch_add(1, Ordering::SeqCst);
        *self.frei.lock().unwrap_or_else(|e| e.into_inner()) = FreiChat::default();
        self.wartend
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        *self
            .vorschlag_brett
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = None;
        self.blaetter
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }
}

/// Token usage reported for an AI turn during preparation (#3103, Karte 3329).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct LiveVerbrauch {
    pub tokens_ein: u64,
    pub tokens_aus: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_treffer: Option<u64>,
}

/// One piece of the streamed answer; always a prefix of the final text.
#[derive(Debug, Clone, Default, Serialize)]
pub struct TutorStueck {
    pub text: String,
    /// While a lesson is prepared: the line of a source just read, with an empty `text` (K4b).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gelesen: Option<String>,
    /// Mitspielen (0.8, S5): `{stand, block}` of a block still being written, with an empty `text`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vorschau: Option<serde_json::Value>,
    /// Live activity during preparation (0.8.14, LZ1), with an empty `text`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aktion: Option<String>,
    /// Model and connection that actually run this turn ("Claude Sonnet 5.5 · API-Schlüssel"),
    /// sent when a round starts or falls back so the window never names a different model (T6p).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modell: Option<String>,
    /// Heartbeat from an active stream (thinking/tool-JSON/SSE) while no visible text arrives (LV1982).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub lebt: bool,
    /// Token usage of a finished AI round during preparation (#3103), with an empty `text`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verbrauch: Option<LiveVerbrauch>,
    /// External web/Wikipedia sources fetched by `web_suche` during this turn (#3554).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub web_quellen: Vec<lern_core::web_suche::WebTreffer>,
}

// Only these targets have a keyring backend enabled in Cargo.toml. Everywhere
// else (Android among them) keyring 3 silently uses its mock store, which
// forgets the key at once: "saved" followed by a grey panel. Say it instead.
#[cfg(any(
    target_os = "macos",
    target_os = "ios",
    target_os = "windows",
    target_os = "linux",
    target_os = "freebsd",
    target_os = "openbsd"
))]
fn eintrag_fuer(service: &str, konto: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(service, konto).map_err(schluesselbund)
}

/// Set once a test vault was opened in this process; never cleared, so a test run that goes on
/// to another vault still stays away from the real key (until the app restarts).
static TESTLAUF: AtomicBool = AtomicBool::new(false);

pub(crate) fn test_vault_offen() {
    TESTLAUF.store(true, Ordering::SeqCst);
}

/// The one place that picks the keychain service; every read, write and delete goes through it.
pub(crate) fn dienst() -> &'static str {
    dienst_fuer(
        TESTLAUF.load(Ordering::SeqCst),
        std::env::var_os(crate::sicherung::DATEN_VARIABLE).is_some_and(|v| !v.is_empty()),
        cfg!(debug_assertions),
    )
}

/// A test vault, a non-empty app data folder (`LERN_APP_DATEN`), or a debug build is a test run.
fn dienst_fuer(test_vault: bool, eigene_daten: bool, debug_build: bool) -> &'static str {
    if test_vault || eigene_daten || debug_build {
        DIENST_TEST
    } else {
        DIENST
    }
}

#[cfg(not(any(
    target_os = "macos",
    target_os = "ios",
    target_os = "windows",
    target_os = "linux",
    target_os = "freebsd",
    target_os = "openbsd"
)))]
fn eintrag_fuer(_service: &str, _konto: &str) -> Result<keyring::Entry, String> {
    Err("Auf diesem System gibt es noch keinen Schlüsselbund für den API-Schlüssel. Der Tutor bleibt aus, die Lektion läuft weiter."
        .to_string())
}

const KEY_UNREADABLE: &str = "Der API-Schlüssel ist gerade nicht lesbar.";

const SCHLUESSELBUND_AUS: &str = "Der Schlüsselbund des Systems antwortet nicht, darum kann die App den API-Schlüssel weder lesen noch speichern. Der Tutor über das Abo braucht keinen Schlüssel und läuft weiter.";

// The learner gets one calm German sentence; the raw error chain goes to the log only (TESTWEG-7).
fn schluesselbund(e: keyring::Error) -> String {
    eprintln!("Schlüsselbund: {}", schluesselbund_log(&e));
    SCHLUESSELBUND_AUS.to_string()
}

/// What the log keeps of a keychain error: never the secret, never the keychain's entries.
fn schluesselbund_log(e: &keyring::Error) -> String {
    match e {
        // Its Display prints the matching credentials with `{:?}`.
        keyring::Error::Ambiguous(v) => format!("{} passende Einträge", v.len()),
        _ => e.to_string(),
    }
}

#[derive(Default)]
struct KeyringSession {
    blocked: BTreeSet<&'static str>,
    /// Services where a read or save already succeeded; later transient errors must not block.
    unlocked: BTreeSet<&'static str>,
    known: BTreeMap<(&'static str, String), bool>,
    /// Keys read or saved in this process, kept only in memory.
    keys: BTreeMap<(&'static str, String), String>,
}

impl KeyringSession {
    fn read(
        &mut self,
        service: &'static str,
        account: &str,
        retry: bool,
        entry: impl FnOnce() -> Result<keyring::Entry, String>,
    ) -> Result<Option<String>, String> {
        let name = (service, account.to_owned());
        if let Some(key) = self.keys.get(&name) {
            return Ok(Some(key.clone()));
        }
        if self.blocked.contains(service) && !retry {
            return Err(KEY_UNREADABLE.into());
        }
        let result = entry().and_then(|entry| match entry.get_password() {
            Ok(key) if !key.trim().is_empty() => Ok(Some(key)),
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(schluesselbund(error)),
        });
        match result {
            Ok(key) => {
                self.blocked.remove(service);
                self.unlocked.insert(service);
                self.known.insert(name.clone(), key.is_some());
                match &key {
                    Some(k) => {
                        self.keys.insert(name, k.clone());
                    }
                    None => {
                        self.keys.remove(&name);
                    }
                }
                Ok(key)
            }
            Err(_) => {
                if !self.unlocked.contains(service) {
                    self.blocked.insert(service);
                }
                self.known.remove(&name);
                self.keys.remove(&name);
                Err(KEY_UNREADABLE.into())
            }
        }
    }

    fn save(
        &mut self,
        service: &'static str,
        account: &str,
        key: &str,
        retry: bool,
        entry: impl FnOnce() -> Result<keyring::Entry, String>,
    ) -> Result<(), String> {
        if self.blocked.contains(service) && !retry {
            return Err(KEY_UNREADABLE.into());
        }
        let result = entry().and_then(|entry| entry.set_password(key).map_err(schluesselbund));
        let name = (service, account.to_owned());
        if result.is_ok() {
            self.blocked.remove(service);
            self.unlocked.insert(service);
            self.known.insert(name.clone(), true);
            self.keys.insert(name, key.to_owned());
        } else if !self.unlocked.contains(service) {
            self.blocked.insert(service);
        }
        result
    }

    fn remove(
        &mut self,
        service: &'static str,
        account: &str,
        entry: impl FnOnce() -> Result<keyring::Entry, String>,
    ) -> Result<(), String> {
        let result = entry().and_then(|entry| match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(schluesselbund(error)),
        });
        let name = (service, account.to_owned());
        if result.is_ok() {
            self.blocked.remove(service);
            self.unlocked.insert(service);
            self.known.insert(name.clone(), false);
            self.keys.remove(&name);
        } else if !self.unlocked.contains(service) {
            self.blocked.insert(service);
        }
        result
    }
}

// One prompt at a time: after a dismissal, queued automatic calls see the blocked state.
static KEYRING: LazyLock<Mutex<KeyringSession>> = LazyLock::new(Mutex::default);

pub(crate) fn known_key(account: &str) -> Option<bool> {
    // A status must return even while a system prompt is open.
    KEYRING
        .try_lock()
        .ok()?
        .known
        .get(&(dienst(), account.to_owned()))
        .copied()
}

#[cfg(test)]
pub(crate) fn key_lesen() -> Result<Option<String>, String> {
    key_lesen_aus(KONTO, false)
}

/// The key of one connection; the settings file only names its account.
pub(crate) fn key_lesen_aus(account: &str, retry: bool) -> Result<Option<String>, String> {
    let mut session = KEYRING.lock().unwrap_or_else(|e| e.into_inner());
    let service = dienst();
    session.read(service, account, retry, || eintrag_fuer(service, account))
}

pub(crate) fn standard_key_may_exist() -> bool {
    known_key(KONTO) != Some(false)
}

/// Keychain calls block (D-Bus, Keychain, Credential Manager), so they run
/// off the async workers.
pub(crate) async fn blockierend<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

/// Emitted after `ausgaben/` or a budget setting may have changed the API usage totals (FB3034).
pub const API_VERBRAUCH_EREIGNIS: &str = "api-verbrauch";

/// Holds the active `ausgaben/` file watcher for the currently open vault (FB3034).
#[derive(Default)]
pub struct AusgabenWacheState {
    pub(crate) wache: Mutex<Option<lern_core::sync::AenderungsWache>>,
}

/// Starts watching `ausgaben/` of the opened vault, replacing any previous watch.
/// Covers every paid call path (free tutor, sheets, coach, voice, etc.) including settlement
/// after `ki::reserviere`.
pub fn ausgaben_wache_starten<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    vault: &lern_core::Vault,
) {
    let Some(state) = app.try_state::<AusgabenWacheState>() else {
        return;
    };
    let mut guard = state.wache.lock().unwrap_or_else(|e| e.into_inner());
    // End the previous vault's watch first so late events never fire for the new vault.
    *guard = None;
    let ordner = vault.path(ki::ORDNER_AUSGABEN);
    let handle = app.clone();
    *guard = std::fs::create_dir_all(&ordner)
        .map_err(|e| e.to_string())
        .and_then(|()| {
            lern_core::sync::AenderungsWache::start(&ordner, move || {
                let _ = tauri::Emitter::emit(&handle, API_VERBRAUCH_EREIGNIS, ());
            })
            .map_err(|e| e.to_string())
        })
        .inspect_err(|e| eprintln!("API-Verbrauch ohne Dateiwache: {e}"))
        .ok();
}

/// Notifies open windows when `ki.json` budget settings change (writes outside `ausgaben/`).
fn melde_api_verbrauch(app: &tauri::AppHandle) {
    let _ = tauri::Emitter::emit(app, API_VERBRAUCH_EREIGNIS, ());
}

fn tutor_stand_mit(
    panel: &TutorPanel,
    vault: Option<&lern_core::Vault>,
    sitzung: Option<Id>,
    (key_da, modell, kostet): (bool, &str, bool),
) -> PanelStand {
    let mut stand = panel.stand_fuer(vault, key_da, kostet, sitzung, modell, STANDARD_MAX_TOKENS);
    stand.grund = standard_grund(stand.grund);
    stand
}

/// Ready or grey (with one calm sentence), budget and history of the lesson.
#[tauri::command]
pub async fn tutor_stand(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
) -> Result<PanelStand, String> {
    let vault = aktueller_vault(&state).ok();
    let sitzung = state
        .lernen
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|l| l.sitzung().id());
    let (key_da, modell, kostet) = verbindungen::standard_verbindung_bereit(&app, Tutor::Frei);
    let mut stand = tutor_stand_mit(
        &tutor.panel,
        vault.as_ref(),
        sitzung,
        (key_da, &modell, kostet),
    );
    stand.grund = grund_lokal(&state, stand.grund);
    Ok(stand)
}

/// One turn of the panel; the text arrives piece by piece through `kanal`.
#[tauri::command]
pub async fn tutor_frage(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    frage: String,
    kanal: Channel<TutorStueck>,
) -> Result<PanelMeldung, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        crate::inspektor::messe_async(
            crate::inspektor::TraceKategorie::Llm,
            "tutor_frage",
            async {
                let vault = aktueller_vault(&state)?;
                crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
                let mut prompt =
                    ki::lade_prompt(&vault, ki::STANDARD_NAME).map_err(|e| e.to_string())?;
                let lektion = state
                    .lernen
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .as_ref()
                    .map(|l| l.sitzung().lektion().clone());
                if let Some(l) = lektion {
                    let titel = l.frontmatter.get_str("titel").unwrap_or_default();
                    let lektionen: Vec<Id> = l.id().into_iter().collect();
                    let gehirn = gefuehrt::gehirn_kontext(&vault, titel, &lektionen);
                    if !gehirn.is_empty() {
                        prompt.text.push_str("\n\n");
                        prompt.text.push_str(&gehirn);
                    }
                }
                let mut kern =
                    GeteilteSitzung::neu(&state.lernen).ok_or("Gerade läuft keine Lektion.")?;
                // The panel gets the steps from the session itself; this adds title, subject and step n/m.
                // An unreadable log must not cost the learner the tutor.
                if let Ok(Some(l)) = wobinich::laufend(&vault, chrono::Local::now().fixed_offset())
                {
                    if l.sitzung == kern.id().to_string() {
                        prompt.text.push_str("\n\n");
                        prompt.text.push_str(&l.als_text());
                    }
                }
                let v = verbindungen::standard_verbindung(&app, Tutor::Frei)?;
                let gewaehlt = if v.modelle.schnell.is_empty() {
                    v.modelle.normal.clone()
                } else {
                    v.modelle.schnell.clone()
                };
                let aufwand = "low".to_string();
                let motor = verbindungen::motor_fuer(
                    &app,
                    &tutor,
                    &v,
                    gewaehlt.clone(),
                    &aufwand,
                    STANDARD_MAX_TOKENS,
                    true,
                )
                .await?;
                let mut senden = |t: &str| {
                    // A closed window only loses the live view; the turn itself finishes.
                    let _ = kanal.send(TutorStueck {
                        text: t.to_string(),
                        ..TutorStueck::default()
                    });
                };
                let antwort = Box::pin(tutor.panel.zug(
                    &motor,
                    &vault,
                    &mut kern,
                    &prompt,
                    &frage,
                    &mut senden,
                ))
                .await
                .map_err(|e| e.to_string())?;
                Ok(PanelMeldung {
                    meldung: melde(
                        &gewaehlt,
                        gesendeter_aufwand(&v, &aufwand),
                        antwort.modell.as_deref(),
                    ),
                    antwort,
                })
            },
        )
        .await
    })
    .await
}

/// A turn of the panel with the model that answered it (MA1).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PanelMeldung {
    #[serde(flatten)]
    pub antwort: PanelAntwort,
    pub meldung: Modellmeldung,
}

#[tauri::command]
pub async fn tutor_key_da(app: tauri::AppHandle) -> Result<bool, String> {
    Ok(verbindungen::standard_verbindung_bereit(&app, Tutor::Frei).0)
}

/// Stores the key in the keychain only; nothing of it is written elsewhere.
#[tauri::command]
pub async fn tutor_key_setzen(
    state: tauri::State<'_, crate::AppState>,
    key: String,
) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal(
        sprache,
        blockierend(move || key_setzen_in(KONTO, &key, true)).await,
    )
}

/// Pasted keys often carry a line break; inner whitespace means a wrong paste.
/// The message never repeats the key.
fn pruefe_key(key: &str) -> Result<String, String> {
    let key = key.trim();
    if key.is_empty() || key.chars().any(char::is_whitespace) {
        return Err("Der Schlüssel ist leer oder enthält Leerzeichen.".into());
    }
    Ok(key.to_string())
}

#[tauri::command]
pub async fn tutor_key_entfernen(state: tauri::State<'_, crate::AppState>) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal(sprache, blockierend(|| key_entfernen_aus(KONTO)).await)
}

pub(crate) fn key_setzen_in(konto: &str, key: &str, retry: bool) -> Result<(), String> {
    let key = pruefe_key(key)?;
    let mut session = KEYRING.lock().unwrap_or_else(|e| e.into_inner());
    let service = dienst();
    session.save(service, konto, &key, retry, || eintrag_fuer(service, konto))
}

/// Like `key_setzen_in`, but allows spaces inside secrets such as WebDAV passwords.
pub(crate) fn geheimnis_setzen_in(konto: &str, wert: &str, retry: bool) -> Result<(), String> {
    if wert.is_empty() {
        return Err("Das Geheimnis darf nicht leer sein.".into());
    }
    let mut session = KEYRING.lock().unwrap_or_else(|e| e.into_inner());
    let service = dienst();
    session.save(service, konto, wert, retry, || eintrag_fuer(service, konto))
}

pub(crate) fn key_entfernen_aus(konto: &str) -> Result<(), String> {
    let mut session = KEYRING.lock().unwrap_or_else(|e| e.into_inner());
    let service = dienst();
    session.remove(service, konto, || eintrag_fuer(service, konto))
}

/// One model offered for a guided session, matching the unified list in `verbindungen.rs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GefuehrtModell {
    pub id: String,
    pub name: String,
    pub hinweis: String,
    /// `true` for saved legacy/custom IDs no longer offered by the provider.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub veraltet: bool,
}

/// Start of "Mit Tutor lernen": ready or not, and what can be picked or continued.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct GefuehrtStand {
    /// `false`: `grund` says why; the rest of the app goes on as usual.
    pub bereit: bool,
    pub grund: Option<String>,
    pub key_da: bool,
    pub budget: Option<Budgetstand>,
    /// All models of the connection (matching `verbindungen.rs::modelle_fuer_verbindung`).
    pub modelle: Vec<GefuehrtModell>,
    pub modell: String,
    pub aufwaende: &'static [&'static str],
    pub aufwand: &'static str,
    pub sitzungen: Vec<TutorSitzungZeile>,
    pub fortschritt: TutorFortschritt,
    /// Sources to ask about: known ones and the PDFs on this device.
    pub quellen: Vec<QuelleZeile>,
    /// The name of the connection the guided tutor runs on.
    pub verbindung: Option<String>,
    /// The ID of the connection evaluated for `bereit` and `budget`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verbindung_id: Option<String>,
    /// A running turn can be cancelled: the subscription engine ends its process.
    pub abbrechbar: bool,
}

/// A finished guided turn and the session after it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct GefuehrtZug {
    pub antwort: GefuehrtAntwort,
    pub ansicht: TutorAnsicht,
    /// What the turn ran on: "Claude-Abo · Opus 5.5".
    pub verbindung: String,
    /// The model that answered, as the connection reported it (MA1).
    pub meldung: Modellmeldung,
}

/// All models a connection offers for a new session, matching the unified list in `verbindungen.rs`.
fn modelle_von(v: &Verbindung) -> Vec<GefuehrtModell> {
    verbindungen::modelle_fuer_verbindung(v)
        .into_iter()
        .map(|fm| {
            let bekannt = MODELLE
                .iter()
                .chain(OPENAI_MODELLE)
                .chain(GEMINI_MODELLE)
                .chain(OPENROUTER_MODELLE)
                .find(|m| m.id == fm.modell.as_str());
            let hinweis = match bekannt {
                Some(m) => m.hinweis.to_string(),
                None if v.art == ART_OPENROUTER => "OpenRouter".into(),
                None if v.art == ART_EIGENER_SERVER && !fm.veraltet => "Eigener Server".into(),
                None if fm.veraltet => "Gespeichert".into(),
                None => verbindungen::LIVE_HINWEIS.into(),
            };
            GefuehrtModell {
                id: fm.modell,
                name: fm.modell_name,
                hinweis,
                veraltet: fm.veraltet,
            }
        })
        .collect()
}

/// Model for a guided turn: the session's model if the connection's provider knows it, else its
/// `normal` model (so an older session continues cleanly after switching providers).
fn gefuehrt_modell_fuer(v: &Verbindung, sitzung_modell: &str) -> String {
    let bekannt = if v.art == ART_OPENROUTER {
        lern_core::verbindungen::openrouter_modell_gueltig(sitzung_modell)
    } else if v.art == ART_EIGENER_SERVER {
        verbindungen::modelle_fuer_verbindung(v)
            .iter()
            .any(|m| m.modell == sitzung_modell)
    } else {
        verbindungen::art_kennt(&v.art, sitzung_modell)
    };
    if bekannt {
        sitzung_modell.to_string()
    } else {
        v.modelle.normal.clone()
    }
}

/// The effort an answer may name: own servers get none.
pub(crate) fn gesendeter_aufwand<'a>(v: &Verbindung, aufwand: &'a str) -> &'a str {
    if v.ist_eigener_server() {
        ""
    } else {
        aufwand
    }
}

/// The built-in lists plus the models fetched from the providers (FB3010) and those of the own
/// servers of this device. Unknown models are priced at the highest rate (`lern_core::ki::preis`).
fn gefuehrt_wahl_gueltig(ordner: &std::path::Path, modell: &str, aufwand: &str) -> bool {
    wahl_gueltig(modell, aufwand)
        || (AUFWAENDE.contains(&aufwand)
            && (verbindungen::modell_waehlbar(modell)
                || verbindungen::eigener_server_hat(ordner, modell)))
}

fn sitzungs_id(id: &str) -> Result<Id, String> {
    id.parse()
        .map_err(|_| "Diese Sitzung gibt es nicht.".to_string())
}

/// Resolves the connection and effective model for a guided turn without silently rerouting a
/// session whose connection was explicitly chosen at start.
fn verbindung_fuer_sitzung(
    ordner: &std::path::Path,
    sitzung_verbindung: Option<&str>,
    sitzung_modell: &str,
) -> Result<(Verbindung, String), String> {
    let v = match sitzung_verbindung.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => verbindungen::fuer_id_aus(ordner, id)?,
        None => verbindungen::fuer_aus(ordner, Tutor::Gefuehrt)?,
    };
    let modell = gefuehrt_modell_fuer(&v, sitzung_modell);
    Ok((v, modell))
}

fn bereitschaft_und_budget(
    v: &Result<Verbindung, String>,
    vault: &lern_core::Vault,
    panel: &TutorPanel,
    modell: Option<&str>,
) -> (bool, Option<String>, bool, Option<Budgetstand>) {
    match v {
        Err(grund) => (false, Some(grund.clone()), false, None),
        Ok(v) if v.art == ART_ABO => (true, None, true, None),
        Ok(v) if v.art == ART_OPENAI_ABO => {
            if verbindungen::chatgpt_may_be_signed_in() {
                (true, None, true, None)
            } else {
                (false, Some(NEU_ANMELDEN.to_string()), false, None)
            }
        }
        Ok(v) if v.art == ART_EIGENER_SERVER => {
            let da = verbindungen::key_may_exist(v);
            (da, (!da).then(|| OHNE_KEY.to_string()), da, None)
        }
        Ok(v) => {
            let key_da = verbindungen::key_may_exist(v);
            let chosen = modell
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|m| gefuehrt_modell_fuer(v, m));
            let modell = chosen.as_deref().unwrap_or_else(|| {
                if v.modelle.schnell.trim().is_empty() {
                    v.modelle.normal.as_str()
                } else {
                    v.modelle.schnell.as_str()
                }
            });
            let stand = panel.stand(Some(vault), key_da, None, modell, LEHR_MAX_TOKENS);
            (stand.bereit, stand.grund, key_da, stand.budget)
        }
    }
}

/// Ready or not with the chosen connection (or default `Tutor::Gefuehrt`) and model. On a
/// connection without cost per call there is no budget to fit.
#[tauri::command]
pub async fn gefuehrt_stand(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    verbindung: Option<String>,
    modell: Option<String>,
) -> Result<GefuehrtStand, String> {
    let vault = aktueller_vault(&state)?;
    let v = match verbindung
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(id) => verbindungen::fuer_id(&app, id),
        None => verbindungen::fuer(&app, Tutor::Gefuehrt),
    };
    let (bereit, grund, key_da, budget) =
        bereitschaft_und_budget(&v, &vault, &tutor.panel, modell.as_deref());
    let (modelle, modell) = match &v {
        Ok(v) => {
            let standard = modell
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|m| gefuehrt_modell_fuer(v, m))
                .unwrap_or_else(|| v.modelle.normal.clone());
            (modelle_von(v), standard)
        }
        Err(_) => (
            MODELLE
                .iter()
                .map(|m| GefuehrtModell {
                    id: m.id.to_string(),
                    name: m.name.to_string(),
                    hinweis: m.hinweis.to_string(),
                    veraltet: false,
                })
                .collect(),
            LEHR_MODELL.to_string(),
        ),
    };
    let abbrechbar = v.as_ref().is_ok_and(|v| v.art == ART_ABO);
    let (verbindung, verbindung_id) = match v.ok() {
        Some(v) => (Some(v.name), Some(v.id)),
        None => (None, None),
    };
    Ok(GefuehrtStand {
        bereit,
        grund: grund_lokal(&state, grund),
        key_da,
        budget,
        modelle,
        modell,
        aufwaende: AUFWAENDE,
        aufwand: LEHR_AUFWAND,
        sitzungen: gefuehrt::liste(&vault).map_err(|e| e.to_string())?,
        fortschritt: gefuehrt::fortschritt(&vault).map_err(|e| e.to_string())?,
        quellen: quelltext::liste(&vault).map_err(|e| e.to_string())?,
        abbrechbar,
        verbindung,
        verbindung_id,
    })
}

/// Lessons of the vault on a topic; reads only and costs no call.
#[tauri::command]
pub async fn gefuehrt_suche(
    state: State<'_, AppState>,
    thema: String,
) -> Result<Vec<TutorTreffer>, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        gefuehrt::finde(&aktueller_vault(&state)?, &thema).map_err(|e| e.to_string())
    })
    .await
}

/// Writes the start of a session; the first paid call is `gefuehrt_zug`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn gefuehrt_start(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    thema: String,
    modus: TutorModus,
    verbindung: Option<String>,
    modell: String,
    aufwand: String,
    lektionen: Vec<String>,
    quelle: Option<String>,
) -> Result<TutorAnsicht, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let daten = crate::sicherung::daten_ordner(&app)?;
        if !gefuehrt_wahl_gueltig(&daten, &modell, &aufwand) {
            return Err("Dieses Modell oder dieser Aufwand steht nicht zur Wahl.".into());
        }
        let verbindung = verbindung
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        if let Some(id) = verbindung.as_deref() {
            verbindungen::gefuehrt_einmal_aus(&daten, id, &modell)?;
        }
        let lektionen = lektionen
            .iter()
            .map(|l| l.parse())
            .collect::<Result<Vec<Id>, _>>()
            .map_err(|_| "Eine Lektion ist ungültig.".to_string())?;
        let quelle = quelle
            .map(|q| q.parse())
            .transpose()
            .map_err(|_| "Diese Quelle gibt es nicht.".to_string())?;
        let vault = aktueller_vault(&state)?;
        let start = Start {
            thema,
            modus,
            verbindung,
            modell,
            aufwand,
            lektionen,
            quelle,
        };
        TutorSitzung::starte(&vault, start)
            .and_then(|s| s.ansicht())
            .map_err(|e| e.to_string())
    })
    .await
}

/// An earlier session as it was left. Calls nothing, whatever is due.
#[tauri::command]
pub async fn gefuehrt_laden(
    state: State<'_, AppState>,
    id: String,
) -> Result<TutorAnsicht, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        TutorSitzung::lade(&aktueller_vault(&state)?, sitzungs_id(&id)?)
            .and_then(|s| s.ansicht())
            .map_err(|e| e.to_string())
    })
    .await
}

/// One action of the learner: written to the log, never a call to the model.
#[tauri::command]
pub async fn gefuehrt_aktion(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
    aktion: TutorAktion,
) -> Result<TutorAnsicht, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
        let mut s = TutorSitzung::lade(&aktueller_vault(&state)?, sitzungs_id(&id)?)
            .map_err(|e| e.to_string())?;
        s.aktion(aktion)
            .and_then(|()| s.ansicht())
            .map_err(|e| e.to_string())
    })
    .await
}

/// One paid turn, only ever on a click of the learner. Shares the slot of the panel:
/// the budget check is not atomic.
#[tauri::command]
pub async fn gefuehrt_zug(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
    art: Zugart,
    kanal: Channel<TutorStueck>,
) -> Result<GefuehrtZug, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        crate::inspektor::messe_async(
            crate::inspektor::TraceKategorie::Llm,
            "gefuehrt_zug",
            async {
                let vault = aktueller_vault(&state)?;
                crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
                lern_core::absturz::setze_breadcrumb(&vault, "tutor_runde");
                // Slot first: read before it, a second click would pay for a turn on an old state.
                let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
                let mut sitzung =
                    TutorSitzung::lade(&vault, sitzungs_id(&id)?).map_err(|e| e.to_string())?;
                // A session synced from another version may name a model without a price here.
                let daten = crate::sicherung::daten_ordner(&app)?;
                if !gefuehrt_wahl_gueltig(&daten, sitzung.modell(), sitzung.aufwand()) {
                    return Err("Das Modell dieser Sitzung steht hier nicht zur Wahl.".into());
                }
                let (v, modell) =
                    verbindung_fuer_sitzung(&daten, sitzung.verbindung(), sitzung.modell())?;
                let verbindung = bezeichnung(&v, &modell);
                let mut senden = |t: &str| {
                    // A closed window only loses the live view; the turn itself finishes.
                    let _ = kanal.send(TutorStueck {
                        text: t.to_string(),
                        ..TutorStueck::default()
                    });
                };
                let motor = verbindungen::motor_fuer(
                    &app,
                    &tutor,
                    &v,
                    modell.clone(),
                    sitzung.aufwand(),
                    LEHR_MAX_TOKENS,
                    true,
                )
                .await?;
                let antwort = Box::pin(gefuehrter_zug(&motor, &mut sitzung, art, &mut senden))
                    .await
                    .map_err(|e| e.to_string())?;
                let ansicht = sitzung.ansicht().map_err(|e| e.to_string())?;
                Ok(GefuehrtZug {
                    meldung: melde(
                        &modell,
                        gesendeter_aufwand(&v, sitzung.aufwand()),
                        antwort.modell.as_deref(),
                    ),
                    antwort,
                    ansicht,
                    verbindung,
                })
            },
        )
        .await
    })
    .await
}

/// What the tutor is told about the learner in this session, so the learner can see it too.
#[tauri::command]
pub async fn gefuehrt_gehirnbild(
    state: State<'_, AppState>,
    id: String,
) -> Result<TutorGehirnbild, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        TutorSitzung::lade(&aktueller_vault(&state)?, sitzungs_id(&id)?)
            .and_then(|s| s.gehirnbild())
            .map_err(|e| e.to_string())
    })
    .await
}

/// The text the app read out of a PDF; the source is created on the first time.
#[tauri::command]
pub async fn quelle_text_ablegen(
    state: State<'_, AppState>,
    datei: String,
    seiten: Vec<SeitenText>,
    hash: Option<String>,
) -> Result<QuelleZeile, String> {
    quelltext::ablegen(&aktueller_vault(&state)?, &datei, &seiten, hash.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn api_verbrauch(state: State<'_, AppState>) -> Result<ki::ApiVerbrauch, String> {
    let sprache = crate::aktuelle_sprache(&state);
    ki::api_verbrauch(&aktueller_vault(&state)?).map_err(|e| crate::ki_fehler(sprache, e))
}

#[tauri::command]
pub async fn tutor_budget(state: State<'_, AppState>) -> Result<Budgetstand, String> {
    let sprache = crate::aktuelle_sprache(&state);
    ki::budgetstand(&aktueller_vault(&state)?).map_err(|e| crate::ki_fehler(sprache, e))
}

#[tauri::command]
pub async fn tutor_budget_setzen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    budget_usd: f64,
    zeitraum: Option<ki::Zeitraum>,
) -> Result<Budgetstand, String> {
    let sprache = crate::aktuelle_sprache(&state);
    let vault = aktueller_vault(&state)?;
    ki::setze_budget(&vault, budget_usd).map_err(|e| crate::ki_fehler(sprache, e))?;
    ki::setze_zeitraum(&vault, zeitraum).map_err(|e| crate::ki_fehler(sprache, e))?;
    let stand = ki::budgetstand(&vault).map_err(|e| crate::ki_fehler(sprache, e))?;
    melde_api_verbrauch(&app);
    Ok(stand)
}

/// How much the tutor talks (RM1), for all devices (`ki.json`).
#[tauri::command]
pub async fn tutor_redemenge(
    state: State<'_, AppState>,
) -> Result<lern_core::redemenge::Redemenge, String> {
    Ok(lern_core::redemenge::lies(&aktueller_vault(&state)?))
}

#[tauri::command]
pub async fn tutor_redemenge_setzen(
    state: State<'_, AppState>,
    redemenge: lern_core::redemenge::Redemenge,
) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    lern_core::redemenge::setze(&aktueller_vault(&state)?, redemenge)
        .map_err(|e| crate::ki_fehler(sprache, e))
}

/// Internet search fallback settings (`ki.json`, default `aus`, #3554).
#[tauri::command]
pub async fn tutor_internet_einstellungen(
    state: State<'_, AppState>,
) -> Result<lern_core::web_suche::InternetEinstellungen, String> {
    Ok(lern_core::web_suche::lies_einstellungen(&aktueller_vault(
        &state,
    )?))
}

#[tauri::command]
pub async fn tutor_internet_einstellungen_setzen(
    state: State<'_, AppState>,
    einstellungen: lern_core::web_suche::InternetEinstellungen,
) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    lern_core::web_suche::setze_einstellungen(&aktueller_vault(&state)?, einstellungen)
        .map_err(|e| crate::ki_fehler(sprache, e))
}

/// Where the budget period starts (weekday 1 to 7, day of the month 1 to 28); `None` is the
/// default, Monday or the 1st.
#[tauri::command]
pub async fn tutor_zeitraum_start_setzen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    start: Option<u32>,
) -> Result<Budgetstand, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&state)?;
        ki::setze_zeitraum_start(&vault, start).map_err(|e| e.to_string())?;
        let stand = ki::budgetstand(&vault).map_err(|e| e.to_string())?;
        melde_api_verbrauch(&app);
        Ok(stand)
    })
    .await
}

/// The limit of one connection on top of the total; `None` removes it.
#[tauri::command]
pub async fn tutor_budget_verbindung_setzen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
    budget_usd: Option<f64>,
) -> Result<Budgetstand, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&state)?;
        ki::setze_budget_verbindung(&vault, &id, budget_usd).map_err(|e| e.to_string())?;
        let stand = ki::budgetstand(&vault).map_err(|e| e.to_string())?;
        melde_api_verbrauch(&app);
        Ok(stand)
    })
    .await
}

/// What the view shows before a part is sent to the tutor. Without a key nothing is offered.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KorrekturStand {
    pub bereit: bool,
    pub key_da: bool,
    pub grund: Option<String>,
    pub kosten_usd: Option<f64>,
    pub hat_aufgabe: bool,
    pub hat_loesung: bool,
    pub prof: Option<String>,
    pub antwort: Option<String>,
}

#[tauri::command]
pub async fn korrektur_key_da(app: tauri::AppHandle) -> Result<bool, String> {
    Ok(verbindungen::standard_verbindung_bereit(&app, Tutor::Vorbereiten).0)
}

#[allow(clippy::too_many_arguments)]
fn korrektur_stand_mit(
    panel: &TutorPanel,
    vault: &lern_core::Vault,
    probe: Id,
    pruefung: &lern_core::altpruefung::Pruefung,
    nr: &str,
    text: &str,
    foto: bool,
    (key_da, modell, kostet): (bool, &str, bool),
) -> Result<KorrekturStand, String> {
    let lage = korrektur::lage(vault, probe, pruefung, nr).map_err(|e| e.to_string())?;
    let panel = panel.stand_fuer(
        Some(vault),
        key_da,
        kostet,
        None,
        modell,
        KORREKTUR_MAX_TOKENS,
    );
    let leer = text.trim().is_empty();
    // The cost of an empty field is what a short answer would cost: the view needs a number
    // before the first letter is typed.
    let probetext = if leer && !foto { "…" } else { text };
    let probefoto = foto.then(|| korrektur::Foto {
        medientyp: "image/jpeg".into(),
        daten: String::new(),
    });
    let (kosten, grund) =
        match korrektur::auftrag(vault, probe, pruefung, nr, Some(probetext), probefoto) {
            Ok(a) => {
                let (kosten, reicht) = if kostet {
                    let k = korrektur_hoechstkosten(&a, modell);
                    (k, panel.budget.as_ref().is_some_and(|b| k <= b.rest_usd))
                } else {
                    (0.0, true)
                };
                let zu_wenig = "Das KI-Budget reicht dafür nicht.".to_string();
                (
                    Some(kosten),
                    standard_grund(panel.grund.clone()).or((!reicht).then_some(zu_wenig)),
                )
            }
            Err(e) => (None, Some(e.to_string())),
        };
    Ok(KorrekturStand {
        bereit: grund.is_none() && panel.bereit && !(leer && !foto),
        key_da,
        grund,
        kosten_usd: kosten,
        hat_aufgabe: lage.hat_aufgabe,
        hat_loesung: lage.hat_loesung,
        prof: lage.prof,
        antwort: lage.antwort,
    })
}

/// Reads only. `foto` says that a photo would go along; its cost is known without its bytes.
#[tauri::command]
pub async fn korrektur_stand(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    probe: String,
    nr: String,
    text: String,
    foto: bool,
) -> Result<KorrekturStand, String> {
    let vault = aktueller_vault(&state)?;
    let probe: Id = crate::parse_id(&probe)?;
    let pruefung = crate::pruefung_zur_probe(&vault, probe)?;
    let (key_da, modell, kostet) =
        verbindungen::standard_verbindung_bereit(&app, Tutor::Vorbereiten);
    let stand = korrektur_stand_mit(
        &tutor.panel,
        &vault,
        probe,
        &pruefung,
        &nr,
        &text,
        foto,
        (key_da, &modell, kostet),
    );
    let mut stand = crate::lokal(crate::aktuelle_sprache(&state), stand)?;
    stand.grund = grund_lokal(&state, stand.grund);
    Ok(stand)
}

/// One paid call, only ever on a click. Writes a proposal, never a correction: those come from
/// the learner's confirmation in `probe_korrigieren`. `foto` is base64 and is not kept.
#[tauri::command]
pub async fn korrektur_vorschlag_holen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    probe: String,
    nr: String,
    text: String,
    foto: Option<String>,
) -> Result<KorrekturErgebnis, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&state)?;
        let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
        let probe: Id = crate::parse_id(&probe)?;
        let pruefung = crate::pruefung_zur_probe(&vault, probe)?;
        // The core decodes before it measures; some room for line breaks, as `bild_anhaenge_pruefen`.
        if foto.as_ref().is_some_and(|f| {
            crate::schutz::base64_zu_gross(f.len(), lern_core::bruecke::MAX_BILD + 1024)
        }) {
            return Err("Das Foto ist zu groß (höchstens 2 MB).".into());
        }
        let foto = foto
            .as_deref()
            .map(korrektur::foto_pruefen)
            .transpose()
            .map_err(|e| e.to_string())?;
        let auftrag = korrektur::auftrag(&vault, probe, &pruefung, &nr, Some(&text), foto)
            .map_err(|e| e.to_string())?;
        let v = verbindungen::standard_verbindung(&app, Tutor::Vorbereiten)?;
        let aufwand = verbindungen::vorbereiten_aufwand_aus(&crate::sicherung::daten_ordner(&app)?);
        let motor = verbindungen::motor_fuer(
            &app,
            &tutor,
            &v,
            v.modelle.normal.clone(),
            &aufwand,
            KORREKTUR_MAX_TOKENS,
            true,
        )
        .await?;
        korrektur_vorschlagen(&motor, &vault, &auftrag)
            .await
            .map_err(|e| e.to_string())
    })
    .await
}

/// The newest proposal per part; reads only.
#[tauri::command]
pub async fn korrektur_vorschlaege(
    state: State<'_, AppState>,
    probe: String,
) -> Result<Vec<KorrekturVorschlag>, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let probe: Id = crate::parse_id(&probe)?;
        korrektur::vorschlaege(&aktueller_vault(&state)?, probe).map_err(|e| e.to_string())
    })
    .await
}

/// Whether a generated exam can be written now, its mix and what it costs at most. Reads only.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KiProbeStand {
    pub bereit: bool,
    /// Without a key the app offers nothing here, not even a reason.
    pub key_da: bool,
    pub grund: Option<String>,
    pub kosten_usd: Option<f64>,
    pub plan: Option<ProbePlan>,
}

fn ki_probe_stand_mit(
    panel: &TutorPanel,
    vault: &lern_core::Vault,
    fach_id: &str,
    heute: chrono::NaiveDate,
    dauer_min: Option<u32>,
    optionen: &kiprobe::Optionen,
    (key_da, modell, kostet): (bool, &str, bool),
) -> KiProbeStand {
    let panel = panel.stand_fuer(Some(vault), key_da, kostet, None, modell, PROBE_MAX_TOKENS);
    let auftrag = match kiprobe::auftrag_mit(vault, fach_id, heute, dauer_min, optionen) {
        Ok(a) => a,
        Err(e) => {
            return KiProbeStand {
                bereit: false,
                key_da,
                grund: Some(e.to_string()),
                kosten_usd: None,
                plan: None,
            }
        }
    };
    let (kosten, reicht) = if kostet {
        let k = probe_hoechstkosten(&auftrag, modell);
        (k, panel.budget.as_ref().is_some_and(|b| k <= b.rest_usd))
    } else {
        (0.0, true)
    };
    let grund = match standard_grund(panel.grund) {
        Some(g) => Some(g),
        None if !reicht => Some("Das KI-Budget reicht für diese Prüfung nicht.".to_string()),
        None => None,
    };
    KiProbeStand {
        bereit: panel.bereit && reicht,
        key_da,
        grund,
        kosten_usd: Some(kosten),
        plan: Some(auftrag.plan),
    }
}

/// Ready, with a key and enough budget for the worst case of this very call.
#[tauri::command]
pub async fn ki_probe_stand(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    fach_id: String,
    dauer_min: Option<u32>,
    optionen: Option<kiprobe::Optionen>,
) -> Result<KiProbeStand, String> {
    let vault = aktueller_vault(&state)?;
    let (key_da, modell, kostet) =
        verbindungen::standard_verbindung_bereit(&app, Tutor::Vorbereiten);
    let heute = chrono::Local::now().date_naive();
    let optionen = optionen.unwrap_or_default();
    let mut stand = ki_probe_stand_mit(
        &tutor.panel,
        &vault,
        &fach_id,
        heute,
        dauer_min,
        &optionen,
        (key_da, &modell, kostet),
    );
    stand.grund = grund_lokal(&state, stand.grund);
    Ok(stand)
}

/// One paid call, only ever on a click of the learner. Shares the slot of the panel: the budget
/// check is not atomic. The answer goes through the core before it reaches the vault.
#[tauri::command]
pub async fn ki_probe_erzeugen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    fach_id: String,
    dauer_min: Option<u32>,
    optionen: Option<kiprobe::Optionen>,
) -> Result<ProbeErzeugt, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let vault = aktueller_vault(&state)?;
        let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
        let heute = chrono::Local::now().date_naive();
        let auftrag = kiprobe::auftrag_mit(
            &vault,
            &fach_id,
            heute,
            dauer_min,
            &optionen.unwrap_or_default(),
        )
        .map_err(|e| e.to_string())?;
        let v = verbindungen::standard_verbindung(&app, Tutor::Vorbereiten)?;
        let aufwand = verbindungen::vorbereiten_aufwand_aus(&crate::sicherung::daten_ordner(&app)?);
        let motor = verbindungen::motor_fuer(
            &app,
            &tutor,
            &v,
            v.modelle.normal.clone(),
            &aufwand,
            PROBE_MAX_TOKENS,
            true,
        )
        .await?;
        probe_erzeugen(&motor, &vault, &auftrag)
            .await
            .map_err(|e| e.to_string())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_shared_key_is_named_as_the_standard_connection() {
        assert_eq!(
            standard_grund(Some(OHNE_KEY.into())).as_deref(),
            Some(OHNE_STANDARD_KEY)
        );
        assert_eq!(standard_grund(Some("x".into())).as_deref(), Some("x"));
        assert_eq!(standard_grund(None), None);
    }

    #[test]
    fn a_session_offers_all_models_of_its_connection_including_legacy_ids() {
        let mut v = lern_core::verbindungen::Verbindungen::aus_alt(&Default::default(), false)
            .verbindungen
            .remove(0);
        v.modelle.schnell = "claude-haiku-5-5".into();
        let l: Vec<_> = modelle_von(&v).into_iter().map(|m| m.id).collect();
        for m in MODELLE {
            assert!(l.contains(&m.id.to_string()));
        }
        assert_eq!(l.len(), MODELLE.len());

        v.modelle.normal = "claude-legacy-custom".into();
        let mit_legacy = modelle_von(&v);
        let legacy = mit_legacy
            .iter()
            .find(|m| m.id == "claude-legacy-custom")
            .unwrap();
        assert!(legacy.veraltet);
        assert!(mit_legacy
            .iter()
            .filter(|m| m.id != "claude-legacy-custom")
            .all(|m| !m.veraltet));
        assert_eq!(mit_legacy.len(), MODELLE.len() + 1);
    }

    #[test]
    fn verbindung_fuer_sitzung_keeps_session_connection_without_silent_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let daten = lern_core::verbindungen::Verbindungen {
            schema: lern_core::verbindungen::SCHEMA.into(),
            verbindungen: vec![
                lern_core::verbindungen::Verbindung {
                    id: "api".into(),
                    name: "Anthropic".into(),
                    art: lern_core::verbindungen::ART_API.into(),
                    modelle: lern_core::verbindungen::Modelle {
                        normal: "claude-opus-5-5".into(),
                        schnell: "claude-haiku-5-5".into(),
                        ..Default::default()
                    },
                    schluessel: Some("anthropic-api-key".into()),
                    rest: std::collections::BTreeMap::new(),
                },
                lern_core::verbindungen::Verbindung {
                    id: "g1".into(),
                    name: "Gemini".into(),
                    art: lern_core::verbindungen::ART_GOOGLE_API.into(),
                    modelle: lern_core::verbindungen::Modelle {
                        normal: "gemini-4-argon".into(),
                        schnell: "gemini-3.8-flash".into(),
                        ..Default::default()
                    },
                    schluessel: Some("google-api-key-g1".into()),
                    rest: std::collections::BTreeMap::new(),
                },
            ],
            tutoren: lern_core::verbindungen::Tutoren {
                frei: Some("api".into()),
                vorbereiten: Some("api".into()),
                gefuehrt: Some("api".into()),
                ..Default::default()
            },
            fallback: Default::default(),
            decision_router: None,
            rest: std::collections::BTreeMap::new(),
        };
        daten.speichere(dir.path()).unwrap();

        // Explicit session connection overrides the default slot.
        let (v, m) = verbindung_fuer_sitzung(dir.path(), Some("g1"), "gemini-3.8-flash").unwrap();
        assert_eq!(v.id, "g1");
        assert_eq!(m, "gemini-3.8-flash");

        // Deleted session connection errors instead of silently falling back to a paid default.
        assert!(
            verbindung_fuer_sitzung(dir.path(), Some("geloescht"), "gemini-3.8-flash").is_err()
        );

        // Legacy session without connection follows `tutoren.gefuehrt`.
        let (v, m) = verbindung_fuer_sitzung(dir.path(), None, "claude-haiku-5-5").unwrap();
        assert_eq!(v.id, "api");
        assert_eq!(m, "claude-haiku-5-5");
    }

    #[test]
    fn bereitschaft_und_budget_follows_selected_connection() {
        let dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(dir.path()).unwrap();
        let panel = TutorPanel::neu();

        // No key account assigned guarantees `key_may_exist` is false regardless of host keyring.
        let api_ohne_key = Ok(lern_core::verbindungen::Verbindung {
            id: "api".into(),
            name: "Anthropic".into(),
            art: lern_core::verbindungen::ART_API.into(),
            modelle: lern_core::verbindungen::Modelle {
                normal: "claude-opus-5-5".into(),
                schnell: "claude-haiku-5-5".into(),
                ..Default::default()
            },
            schluessel: None,
            rest: std::collections::BTreeMap::new(),
        });
        let (bereit_api, grund_api, key_api, _) =
            bereitschaft_und_budget(&api_ohne_key, &vault, &panel, Some("claude-opus-5-5"));
        assert!(!bereit_api);
        assert!(!key_api);
        assert!(grund_api.is_some());

        if cfg!(feature = "abo-motor") {
            let abo = Ok(lern_core::verbindungen::Verbindung {
                id: "abo".into(),
                name: "Claude-Abo".into(),
                art: ART_ABO.into(),
                modelle: lern_core::verbindungen::Modelle::default(),
                schluessel: None,
                rest: std::collections::BTreeMap::new(),
            });
            let (bereit_abo, grund_abo, key_abo, budget_abo) =
                bereitschaft_und_budget(&abo, &vault, &panel, Some("claude-haiku-5-5"));
            assert!(bereit_abo);
            assert!(grund_abo.is_none());
            assert!(key_abo);
            assert!(budget_abo.is_none());
        }
    }

    #[test]
    fn a_broken_session_id_is_a_plain_message() {
        assert_eq!(
            sitzungs_id("kaputt").unwrap_err(),
            "Diese Sitzung gibt es nicht."
        );
        let id = Id::new();
        assert_eq!(sitzungs_id(&id.to_string()).unwrap(), id);
    }

    #[test]
    fn a_pasted_key_is_trimmed_and_a_broken_one_refused_without_echo() {
        assert_eq!(pruefe_key("  sk-ant-abc\n").unwrap(), "sk-ant-abc");
        for falsch in ["", "   ", "sk-ant abc"] {
            let e = pruefe_key(falsch).unwrap_err();
            assert!(!e.contains("abc"), "{e}");
        }
    }

    #[test]
    fn keychain_error_is_german_and_keeps_raw_text_and_entries_out() {
        let roh = keyring::Error::PlatformFailure("zbus error: os error 20".into());
        assert_eq!(schluesselbund_log(&roh), roh.to_string());
        let meldung = schluesselbund(roh);
        assert_eq!(meldung, SCHLUESSELBUND_AUS);
        assert!(meldung.contains("Abo") && !meldung.contains("Anmeldung"));
        assert!(
            !meldung.contains("zbus") && !meldung.contains('('),
            "{meldung}"
        );

        let eintrag = ScheinEintrag(Schein::default(), ("d".into(), "konto-name".into()));
        let doppelt = keyring::Error::Ambiguous(vec![Box::new(eintrag)]);
        assert_eq!(schluesselbund_log(&doppelt), "1 passende Einträge");
    }

    /// Stand-in keychain shared by every entry, keyed by (service, account), so a test sees
    /// which entry a call really reached. The real keychain is never touched.
    #[derive(Debug, Default, Clone)]
    struct Schein {
        secrets: std::sync::Arc<Mutex<BTreeMap<DienstKonto, Vec<u8>>>>,
        reads: std::sync::Arc<AtomicU64>,
        locked: std::sync::Arc<AtomicBool>,
    }

    type DienstKonto = (String, String);

    #[derive(Debug)]
    struct ScheinEintrag(Schein, DienstKonto);

    impl keyring::credential::CredentialApi for ScheinEintrag {
        fn set_secret(&self, s: &[u8]) -> keyring::Result<()> {
            self.0
                .secrets
                .lock()
                .unwrap()
                .insert(self.1.clone(), s.to_vec());
            Ok(())
        }
        fn get_secret(&self) -> keyring::Result<Vec<u8>> {
            self.0.reads.fetch_add(1, Ordering::SeqCst);
            if self.0.locked.load(Ordering::SeqCst) {
                return Err(keyring::Error::NoStorageAccess(Box::new(
                    std::io::Error::other("Unlock dismissed"),
                )));
            }
            let m = self.0.secrets.lock().unwrap();
            m.get(&self.1).cloned().ok_or(keyring::Error::NoEntry)
        }
        fn delete_credential(&self) -> keyring::Result<()> {
            let mut m = self.0.secrets.lock().unwrap();
            m.remove(&self.1).map(drop).ok_or(keyring::Error::NoEntry)
        }
        fn as_any(&self) -> &dyn std::any::Any {
            self
        }
    }

    impl keyring::credential::CredentialBuilderApi for Schein {
        fn build(
            &self,
            _: Option<&str>,
            dienst: &str,
            konto: &str,
        ) -> keyring::Result<Box<keyring::credential::Credential>> {
            let k = (dienst.to_string(), konto.to_string());
            Ok(Box::new(ScheinEintrag(self.clone(), k)))
        }
        fn as_any(&self) -> &dyn std::any::Any {
            self
        }
    }

    #[test]
    fn only_a_test_run_is_kept_off_the_real_keychain_entry() {
        assert_eq!(dienst_fuer(false, false, false), DIENST);
        assert_eq!(dienst_fuer(true, false, false), DIENST_TEST);
        assert_eq!(dienst_fuer(false, true, false), DIENST_TEST);
        assert_eq!(dienst_fuer(false, false, true), DIENST_TEST);
        assert_eq!(dienst_fuer(true, true, true), DIENST_TEST);
        // Debug builds (including `cargo test` and `cargo tauri dev`) never touch the real keychain.
        assert_eq!(dienst(), DIENST_TEST);
    }

    /// The accident of 11. 11. 2026: a test run replaced the real key with a fake one.
    #[test]
    fn with_a_test_vault_open_replacing_the_key_never_reaches_the_real_entry() {
        let schein = Schein::default();
        keyring::set_default_credential_builder(Box::new(schein.clone()));
        let echt = (DIENST.to_string(), KONTO.to_string());
        schein
            .secrets
            .lock()
            .unwrap()
            .insert(echt.clone(), b"sk-echt".to_vec());

        let dir = tempfile::tempdir().unwrap();
        let mut info = lern_core::Vault::init(dir.path()).unwrap().info().clone();
        info.test = true;
        std::fs::write(
            dir.path().join("vault.json"),
            serde_json::to_string(&info).unwrap(),
        )
        .unwrap();
        crate::open_vault(&crate::AppState::default(), dir.path()).unwrap();

        tauri::async_runtime::block_on(async {
            for _ in 0..2 {
                assert!(verbindungen::standard_verbindung_bereit_aus(dir.path(), Tutor::Frei).0);
                assert!(
                    verbindungen::standard_verbindung_bereit_aus(dir.path(), Tutor::Vorbereiten).0
                );
                assert_eq!(
                    crate::verbindungen::chatgpt_stand()
                        .await
                        .unwrap()
                        .angemeldet,
                    None
                );
            }
        });
        assert_eq!(schein.reads.load(Ordering::SeqCst), 0);

        assert_eq!(key_lesen().unwrap(), None);
        key_setzen_in(KONTO, "sk-schein", true).unwrap();
        assert_eq!(key_lesen().unwrap().as_deref(), Some("sk-schein"));
        key_entfernen_aus(KONTO).unwrap();
        assert_eq!(key_lesen().unwrap(), None);
        let m = schein.secrets.lock().unwrap();
        assert_eq!(m.get(&echt).map(Vec::as_slice), Some(&b"sk-echt"[..]));
    }

    #[test]
    fn dismissed_unlock_blocks_automatic_reads_until_an_explicit_retry_or_save() {
        let schein = Schein::default();
        let mut session = KeyringSession::default();
        let entry = |account: &str| {
            keyring::Entry::new_with_credential(Box::new(ScheinEintrag(
                schein.clone(),
                (DIENST_TEST.into(), account.into()),
            )))
        };
        schein.locked.store(true, Ordering::SeqCst);
        assert_eq!(
            session.read(DIENST_TEST, KONTO, false, || Ok(entry(KONTO))),
            Err(KEY_UNREADABLE.into())
        );
        assert!(session
            .read(DIENST_TEST, "other", false, || Ok(entry("other")))
            .is_err());
        assert_eq!(schein.reads.load(Ordering::SeqCst), 1);
        assert!(session
            .read(DIENST_TEST, KONTO, true, || Ok(entry(KONTO)))
            .is_err());
        assert_eq!(schein.reads.load(Ordering::SeqCst), 2);

        schein.locked.store(false, Ordering::SeqCst);
        session
            .save(DIENST_TEST, KONTO, "sk-test", true, || Ok(entry(KONTO)))
            .unwrap();
        assert_eq!(
            session
                .read(DIENST_TEST, KONTO, false, || Ok(entry(KONTO)))
                .unwrap()
                .as_deref(),
            Some("sk-test")
        );
        assert_eq!(schein.reads.load(Ordering::SeqCst), 2);
        assert_eq!(
            session
                .read(DIENST_TEST, "other", false, || Ok(entry("other")))
                .unwrap(),
            None
        );
        assert_eq!(schein.reads.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn cached_key_survives_locked_keychain_and_tracks_save_and_remove() {
        let schein = Schein::default();
        schein
            .secrets
            .lock()
            .unwrap()
            .insert((DIENST_TEST.into(), KONTO.into()), b"sk-1".to_vec());
        let mut session = KeyringSession::default();
        let entry = |account: &str| {
            keyring::Entry::new_with_credential(Box::new(ScheinEintrag(
                schein.clone(),
                (DIENST_TEST.into(), account.into()),
            )))
        };

        assert_eq!(
            session
                .read(DIENST_TEST, KONTO, false, || Ok(entry(KONTO)))
                .unwrap()
                .as_deref(),
            Some("sk-1")
        );
        assert_eq!(schein.reads.load(Ordering::SeqCst), 1);

        // Keychain locks mid-session: cached key still reads from memory without touching it.
        schein.locked.store(true, Ordering::SeqCst);
        assert_eq!(
            session
                .read(DIENST_TEST, KONTO, false, || Ok(entry(KONTO)))
                .unwrap()
                .as_deref(),
            Some("sk-1")
        );
        assert_eq!(
            session
                .read(DIENST_TEST, KONTO, true, || Ok(entry(KONTO)))
                .unwrap()
                .as_deref(),
            Some("sk-1")
        );
        assert_eq!(schein.reads.load(Ordering::SeqCst), 1);

        // An uncached account fails while locked, but does not block the already-unlocked service.
        assert_eq!(
            session.read(DIENST_TEST, "other", false, || Ok(entry("other"))),
            Err(KEY_UNREADABLE.into())
        );
        assert_eq!(schein.reads.load(Ordering::SeqCst), 2);
        schein.locked.store(false, Ordering::SeqCst);
        assert_eq!(
            session
                .read(DIENST_TEST, "other", false, || Ok(entry("other")))
                .unwrap(),
            None
        );
        assert_eq!(schein.reads.load(Ordering::SeqCst), 3);

        // Save updates the in-memory copy; remove clears it.
        session
            .save(DIENST_TEST, KONTO, "sk-2", false, || Ok(entry(KONTO)))
            .unwrap();
        schein.locked.store(true, Ordering::SeqCst);
        assert_eq!(
            session
                .read(DIENST_TEST, KONTO, false, || Ok(entry(KONTO)))
                .unwrap()
                .as_deref(),
            Some("sk-2")
        );
        assert_eq!(schein.reads.load(Ordering::SeqCst), 3);

        schein.locked.store(false, Ordering::SeqCst);
        session
            .remove(DIENST_TEST, KONTO, || Ok(entry(KONTO)))
            .unwrap();
        assert_eq!(
            session
                .read(DIENST_TEST, KONTO, false, || Ok(entry(KONTO)))
                .unwrap(),
            None
        );
        assert_eq!(schein.reads.load(Ordering::SeqCst), 4);
    }

    #[test]
    fn stream_pieces_reach_the_ui_as_text_objects() {
        let s = serde_json::to_value(TutorStueck {
            text: "Was ".into(),
            ..TutorStueck::default()
        })
        .unwrap();
        assert_eq!(s, serde_json::json!({"text": "Was "}));
        let g = serde_json::to_value(TutorStueck {
            gelesen: Some("Notizen.md gelesen".into()),
            ..TutorStueck::default()
        })
        .unwrap();
        assert_eq!(
            g,
            serde_json::json!({"text": "", "gelesen": "Notizen.md gelesen"})
        );
        let l = serde_json::to_value(TutorStueck {
            lebt: true,
            ..TutorStueck::default()
        })
        .unwrap();
        assert_eq!(l, serde_json::json!({"text": "", "lebt": true}));
        let v = serde_json::to_value(TutorStueck {
            verbrauch: Some(LiveVerbrauch {
                tokens_ein: 1_200,
                tokens_aus: 340,
                cache_treffer: None,
            }),
            ..TutorStueck::default()
        })
        .unwrap();
        assert_eq!(
            v,
            serde_json::json!({"text": "", "verbrauch": {"tokens_ein": 1200, "tokens_aus": 340}})
        );
        let vc = serde_json::to_value(TutorStueck {
            verbrauch: Some(LiveVerbrauch {
                tokens_ein: 1_200,
                tokens_aus: 340,
                cache_treffer: Some(900),
            }),
            ..TutorStueck::default()
        })
        .unwrap();
        assert_eq!(
            vc,
            serde_json::json!({"text": "", "verbrauch": {"tokens_ein": 1200, "tokens_aus": 340, "cache_treffer": 900}})
        );
    }

    #[test]
    fn guided_models_cover_every_provider_and_fall_back_on_mismatch() {
        let verbindung = |art: &str, normal: &str, schnell: &str| Verbindung {
            id: "v".into(),
            name: "V".into(),
            art: art.into(),
            modelle: lern_core::verbindungen::Modelle {
                normal: normal.into(),
                schnell: schnell.into(),
                ..Default::default()
            },
            schluessel: None,
            rest: std::collections::BTreeMap::new(),
        };

        let gemini = verbindung(
            lern_core::verbindungen::ART_GOOGLE_API,
            "gemini-4-argon",
            "gemini-3.8-flash",
        );
        let ids: Vec<String> = modelle_von(&gemini).into_iter().map(|m| m.id).collect();
        assert_eq!(ids, GEMINI_MODELLE.iter().map(|m| m.id).collect::<Vec<_>>());
        assert_eq!(
            gefuehrt_modell_fuer(&gemini, "gemini-3.8-flash"),
            "gemini-3.8-flash"
        );
        assert_eq!(
            gefuehrt_modell_fuer(&gemini, "claude-opus-5-5"),
            "gemini-4-argon"
        );

        let openai = verbindung(
            lern_core::verbindungen::ART_OPENAI_API,
            "gpt-6.1-sol",
            "gpt-6-luna",
        );
        let ids: Vec<String> = modelle_von(&openai).into_iter().map(|m| m.id).collect();
        assert_eq!(ids, OPENAI_MODELLE.iter().map(|m| m.id).collect::<Vec<_>>());
        assert_eq!(gefuehrt_modell_fuer(&openai, "gpt-6-luna"), "gpt-6-luna");
        assert_eq!(
            gefuehrt_modell_fuer(&openai, "gemini-4-argon"),
            "gpt-6.1-sol"
        );

        let mut openrouter = verbindung(
            lern_core::verbindungen::ART_OPENROUTER,
            "anthropic/claude-sonnet-4",
            "deepseek/deepseek-r1:free",
        );
        openrouter.modelle.auswahl = vec![
            "anthropic/claude-sonnet-4".into(),
            "deepseek/deepseek-r1:free".into(),
            "meta-llama/llama-3.3-70b-instruct".into(),
        ];
        let ids: Vec<String> = modelle_von(&openrouter).into_iter().map(|m| m.id).collect();
        assert_eq!(
            ids,
            [
                "anthropic/claude-sonnet-4",
                "deepseek/deepseek-r1:free",
                "meta-llama/llama-3.3-70b-instruct",
            ]
        );
        assert_eq!(
            gefuehrt_modell_fuer(&openrouter, "openai/gpt-4o"),
            "openai/gpt-4o"
        );
    }

    #[test]
    fn ausgaben_wache_emits_api_verbrauch_on_change() {
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(dir.path()).unwrap();
        let app = tauri::test::mock_app();
        app.manage(AusgabenWacheState::default());

        let (tx, rx) = std::sync::mpsc::channel();
        app.listen(API_VERBRAUCH_EREIGNIS, move |_| {
            let _ = tx.send(());
        });

        ausgaben_wache_starten(app.handle(), &vault);
        let ausgaben = vault.path(ki::ORDNER_AUSGABEN);
        assert!(ausgaben.is_dir());

        std::fs::write(ausgaben.join("test.jsonl"), "{}\n").unwrap();
        rx.recv_timeout(std::time::Duration::from_secs(5))
            .expect("writing to ausgaben/ should emit api-verbrauch");
    }

    fn speichere_verbindung(ordner: &std::path::Path, art: &str, normal: &str, schnell: &str) {
        let daten = lern_core::verbindungen::Verbindungen {
            schema: lern_core::verbindungen::SCHEMA.into(),
            verbindungen: vec![Verbindung {
                id: "aktiv".into(),
                name: "Test".into(),
                art: art.into(),
                modelle: lern_core::verbindungen::Modelle {
                    normal: normal.into(),
                    schnell: schnell.into(),
                    ..Default::default()
                },
                schluessel: None,
                rest: std::collections::BTreeMap::new(),
            }],
            tutoren: lern_core::verbindungen::Tutoren {
                frei: Some("aktiv".into()),
                vorbereiten: Some("aktiv".into()),
                gefuehrt: Some("aktiv".into()),
                ..Default::default()
            },
            fallback: Default::default(),
            decision_router: None,
            rest: std::collections::BTreeMap::new(),
        };
        daten.speichere(ordner).unwrap();
    }

    #[test]
    fn tutor_stand_ignores_zero_api_budget_for_subscriptions_only() {
        let vault_dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(vault_dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        ki::setze_budget(&vault, 0.0).unwrap();
        let panel = TutorPanel::neu();

        let abo_arten: Vec<(&str, &str, &str)> = if cfg!(feature = "abo-motor") {
            vec![
                (ART_OPENAI_ABO, "gpt-6.1-sol", "gpt-6-luna"),
                (ART_ABO, "claude-opus-5-5", "claude-haiku-5-5"),
            ]
        } else {
            vec![(ART_OPENAI_ABO, "gpt-6.1-sol", "gpt-6-luna")]
        };
        for (art, normal, schnell) in abo_arten {
            let daten = tempfile::tempdir().unwrap();
            speichere_verbindung(daten.path(), art, normal, schnell);
            let (key_da, modell, kostet) =
                verbindungen::standard_verbindung_bereit_aus(daten.path(), Tutor::Frei);
            assert!(key_da, "{art}");
            assert!(!kostet, "{art}");
            let stand = tutor_stand_mit(&panel, Some(&vault), None, (key_da, &modell, kostet));
            assert!(stand.bereit, "{art}: {stand:?}");
            assert_eq!(stand.grund, None);
            assert_eq!(stand.budget, None);
        }

        // Subscription without credentials still stays blocked.
        let ohne_login = tutor_stand_mit(&panel, Some(&vault), None, (false, "gpt-6-luna", false));
        assert!(!ohne_login.bereit);
        assert_eq!(ohne_login.grund.as_deref(), Some(OHNE_STANDARD_KEY));

        // Paid API connection stays blocked at $0 API budget.
        let api_dir = tempfile::tempdir().unwrap();
        speichere_verbindung(
            api_dir.path(),
            lern_core::verbindungen::ART_API,
            "claude-opus-5-5",
            "claude-haiku-5-5",
        );
        let (key_da, modell, kostet) =
            verbindungen::standard_verbindung_bereit_aus(api_dir.path(), Tutor::Frei);
        assert!(key_da);
        assert!(kostet);
        let stand = tutor_stand_mit(&panel, Some(&vault), None, (key_da, &modell, kostet));
        assert!(!stand.bereit);
        assert_eq!(stand.grund.as_deref(), Some(lern_ki_http::OHNE_BUDGET));
    }

    #[test]
    fn korrektur_stand_ignores_zero_api_budget_for_subscriptions_only() {
        use lern_core::altpruefung::{Altaufgabe, Art, Pruefung, Teilaufgabe};

        let vault_dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(vault_dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        ki::setze_budget(&vault, 0.0).unwrap();
        let panel = TutorPanel::neu();
        let pruefung = Pruefung {
            id: Id::new(),
            titel: "Klausur".into(),
            fach: None,
            datum: None,
            art: Art::Pruefung,
            dauer_min: Some(60),
            max: None,
            unberuehrt: false,
            teilaufgaben: vec![Teilaufgabe {
                nr: "1".into(),
                punkte: 6.0,
                typ: None,
                familie: None,
                hauptknoten: None,
                themen: vec![],
                titel: None,
                quelle: None,
                link: None,
                ausschnitt: None,
                kapitel: vec![],
                lektionen: vec![],
                altaufgaben: vec![Altaufgabe {
                    lektion: "L".into(),
                    titel: "Teil 1".into(),
                    aufgabe: "Berechne $x$.".into(),
                    loesung: Some("$x = 1$".into()),
                    bilder: vec![],
                }],
            }],
            prof: Some("Prof. Muster".into()),
            quelle: None,
            link: None,
            notenschluessel: None,
            hilfsmittel: None,
            ki: None,
            ki_bestaetigt: None,
        };
        let probe = lern_core::probepruefung::starte(&vault, &pruefung, None).unwrap();
        lern_core::probepruefung::gib_ab(&vault, probe).unwrap();

        let abo_arten: Vec<(&str, &str, &str)> = if cfg!(feature = "abo-motor") {
            vec![
                (ART_OPENAI_ABO, "gpt-6.1-sol", "gpt-6-luna"),
                (ART_ABO, "claude-opus-5-5", "claude-haiku-5-5"),
            ]
        } else {
            vec![(ART_OPENAI_ABO, "gpt-6.1-sol", "gpt-6-luna")]
        };
        for (art, normal, schnell) in abo_arten {
            let daten = tempfile::tempdir().unwrap();
            speichere_verbindung(daten.path(), art, normal, schnell);
            let (key_da, modell, kostet) =
                verbindungen::standard_verbindung_bereit_aus(daten.path(), Tutor::Vorbereiten);
            assert!(key_da, "{art}");
            assert!(!kostet, "{art}");
            let stand = korrektur_stand_mit(
                &panel,
                &vault,
                probe,
                &pruefung,
                "1",
                "Meine Antwort",
                false,
                (key_da, &modell, kostet),
            )
            .unwrap();
            assert!(stand.bereit, "{art}: {stand:?}");
            assert_eq!(stand.grund, None);
            assert_eq!(stand.kosten_usd, Some(0.0));
        }

        // Paid API connection stays blocked at $0 API budget with positive cost estimate.
        let api_dir = tempfile::tempdir().unwrap();
        speichere_verbindung(
            api_dir.path(),
            lern_core::verbindungen::ART_API,
            "claude-opus-5-5",
            "claude-haiku-5-5",
        );
        let (key_da, modell, kostet) =
            verbindungen::standard_verbindung_bereit_aus(api_dir.path(), Tutor::Vorbereiten);
        assert!(key_da);
        assert!(kostet);
        let stand = korrektur_stand_mit(
            &panel,
            &vault,
            probe,
            &pruefung,
            "1",
            "Meine Antwort",
            false,
            (key_da, &modell, kostet),
        )
        .unwrap();
        assert!(!stand.bereit);
        assert!(stand.grund.is_some());
        assert!(stand.kosten_usd.is_some_and(|k| k > 0.0));
    }

    #[test]
    fn ki_probe_stand_ignores_zero_api_budget_for_subscriptions_only() {
        let vault_dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(vault_dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        ki::setze_budget(&vault, 0.0).unwrap();
        let fach =
            lern_core::objekte::create(&vault, lern_core::objekte::Typ::Fach, "Physik", None)
                .unwrap();
        let _thema = lern_core::objekte::create(
            &vault,
            lern_core::objekte::Typ::Thema,
            "Mechanik",
            fach.id(),
        )
        .unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let heute: chrono::NaiveDate = "2026-10-31".parse().unwrap();
        let optionen = kiprobe::Optionen::default();
        let panel = TutorPanel::neu();

        let abo_arten: Vec<(&str, &str, &str)> = if cfg!(feature = "abo-motor") {
            vec![
                (ART_OPENAI_ABO, "gpt-6.1-sol", "gpt-6-luna"),
                (ART_ABO, "claude-opus-5-5", "claude-haiku-5-5"),
            ]
        } else {
            vec![(ART_OPENAI_ABO, "gpt-6.1-sol", "gpt-6-luna")]
        };
        for (art, normal, schnell) in abo_arten {
            let daten = tempfile::tempdir().unwrap();
            speichere_verbindung(daten.path(), art, normal, schnell);
            let (key_da, modell, kostet) =
                verbindungen::standard_verbindung_bereit_aus(daten.path(), Tutor::Vorbereiten);
            assert!(key_da, "{art}");
            assert!(!kostet, "{art}");
            let stand = ki_probe_stand_mit(
                &panel,
                &vault,
                &fach_id,
                heute,
                Some(60),
                &optionen,
                (key_da, &modell, kostet),
            );
            assert!(stand.bereit, "{art}: {stand:?}");
            assert_eq!(stand.grund, None);
            assert_eq!(stand.kosten_usd, Some(0.0));
            assert!(stand.plan.is_some());
        }

        // Paid API connection stays blocked at $0 API budget with positive cost estimate.
        let api_dir = tempfile::tempdir().unwrap();
        speichere_verbindung(
            api_dir.path(),
            lern_core::verbindungen::ART_API,
            "claude-opus-5-5",
            "claude-haiku-5-5",
        );
        let (key_da, modell, kostet) =
            verbindungen::standard_verbindung_bereit_aus(api_dir.path(), Tutor::Vorbereiten);
        assert!(key_da);
        assert!(kostet);
        let stand = ki_probe_stand_mit(
            &panel,
            &vault,
            &fach_id,
            heute,
            Some(60),
            &optionen,
            (key_da, &modell, kostet),
        );
        assert!(!stand.bereit);
        assert!(stand.grund.is_some());
        assert!(stand.kosten_usd.is_some_and(|k| k > 0.0));
    }
}
