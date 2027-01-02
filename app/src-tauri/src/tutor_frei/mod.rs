//! The free tutor as Tauri commands: a question, a sheet, and the clicks that follow. What may be
//! read, shown and written is decided in `lern_mcp::tutor` and `lern_core`. Here only the key comes
//! out of the keychain, and what waits for a click stays on this side of the window, so the
//! interface can only say yes or no to it, never hand in something of its own.

use std::sync::atomic::Ordering;
use std::time::Instant;

use chrono::{DateTime, FixedOffset, Local};
use lern_core::blatt::vorschau::{BlattVorschau, BlattWahl};
use lern_core::bretter;
use lern_core::bretter::fachgrenze::Fachgrenze;
use lern_core::buehne::BrettSicht;
use lern_core::gefuehrt::{self, ChatAustausch, FreiChat, Messung};
use lern_core::korrektur;
use lern_core::modellmeldung::{melde, Modellmeldung};
use lern_core::skills;
use lern_core::steuerung::KlickKarte;
use lern_core::{Id, Vault};
use lern_ki_http::{
    blatt_lesen, frei_zug_mit_optionen, vorbereiten_zug_mit_optionen, Anbieter, Austausch,
    BlattQuelle, Client, FreiOptionen, Gemini, GeminiKonfig, Konfig, OpenAi, OpenAiKonfig,
    PanelStand, WebSucheWerkzeug, ZusatzWerkzeug, BLATT_MAX_TOKENS, FREI_MAX_TOKENS,
    FREI_MAX_VERLAUF, LEHR_AUFWAND, LEHR_MODELL, MAX_BLATT_FOTOS, NEU_ANMELDEN, OHNE_BUDGET,
    OHNE_KEY, VORBEREITEN_MAX_TOKENS,
};
use lern_mcp::tutor::{blatt_eintragen, TutorKasten, Vorhaben};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{Emitter, Manager, State};

use crate::tutor::{TutorState, TutorStueck};
use crate::verbindungen::{self, bezeichnung};
use crate::{aktueller_vault, AppState};
#[cfg(feature = "abo-motor")]
use lern_core::verbindungen::ART_ABO;
use lern_core::verbindungen::{
    Tutor, Verbindung, ART_EIGENER_SERVER, ART_GOOGLE_API, ART_OPENAI_ABO, ART_OPENAI_API,
    ART_OPENROUTER,
};

mod fallback;
mod kontext;
#[cfg(test)]
mod tests;

#[allow(unused_imports)]
pub(crate) use fallback::{aufwand_aus, denker_modell_aus, modell_aus, zug_aufwand};
#[cfg(test)]
#[allow(unused_imports)]
pub use kontext::kontext_text;
#[allow(unused_imports)]
pub(crate) use kontext::{
    aktive_grenze, assembler_system_zusatz, assembler_system_zusatz_mit_bericht,
    baue_assembler_vorlauf, begleit_lage, didaktik_zustand, frage_kontext, getippt,
    leitplanken_fuer, sperre_zeige_pdf, vorbereitungen_zeilen,
};
#[allow(unused_imports)]
pub use kontext::{ErklaerOrt, FreiKontext, OffeneKarte, StiftBild, UebungLiveBlickKontext};

use fallback::{bei_limit, ersatz_aus, fallback_kosten_aus, runden_aufwand, vorab_ausweichen};
#[cfg(feature = "abo-motor")]
use kontext::datei_austausch_aus;
use kontext::{
    begleit_lage_fuer, brett_bilder_laden, datei_inhalt, foto_roh_bytes, freie_lage,
    haenge_pre_retrieval_an, pre_retrieval_laden, runden_kontext_mit_skript, schau_foto_mit_pfad,
    stift_foto, BrettBildStatus, TUTOR,
};

/// The `stand` of a round that belongs to no chat (the builds of KW6): never the one that is open.
pub(crate) const KEIN_CHAT: u64 = u64::MAX;

/// What a round that was ended says; the window shows it as its one calm line.
pub(crate) const ABGEBROCHEN: &str = "Abgebrochen.";

type Runde<'a> = tokio::sync::MutexGuard<'a, Option<(u64, String)>>;
type Abbruch = tokio::sync::watch::Receiver<()>;

/// The turn of a free question (0.6, K3). One that finds another in flight ends it, waits until
/// it is gone and gets what that one was asked: the request the tutor goes back to afterwards.
/// It listens for its own stop before it waits, so a third question meanwhile is heard (audit
/// 0.6, 26). A question from a chat already left behind (`frei_stand` moved on) is dropped.
async fn antreten(tutor: &TutorState) -> (Runde<'_>, Option<String>, Abbruch) {
    if let Ok(mut runde) = tutor.frei_runde.try_lock() {
        // Clear any leftover entry from an earlier failed turn when no turn is running.
        *runde = None;
        return (runde, None, tutor.frei_abbruch.subscribe());
    }
    tutor.frei_abbruch.send_replace(());
    let abbruch = tutor.frei_abbruch.subscribe();
    #[cfg(feature = "abo-motor")]
    {
        let abo = std::sync::Arc::clone(&tutor.abo);
        let _ = tauri::async_runtime::spawn_blocking(move || abo.abbrechen()).await;
    }
    let mut runde = tutor.frei_runde.lock().await;
    let stand = tutor.frei_stand.load(Ordering::SeqCst);
    let bitte = runde
        .take()
        .and_then(|(s, frage)| (s == stand).then_some(frage));
    (runde, bitte, abbruch)
}

/// A question in between: the one it cut off stays in the chat, `wb_unterbrochen` on the open
/// whiteboard, and the line that tells the tutor to answer and then go on by himself.
fn dazwischen(
    tutor: &TutorState,
    vault: &Vault,
    k: &mut FreiKontext,
    bitte: &str,
    frage: &str,
    lektion: bool,
    jetzt: DateTime<FixedOffset>,
) {
    // Else a failing answer leaves the next question knowing nothing of `bitte` (audit 0.6, 7).
    // A chat that cannot be written keeps it in memory for `verlasse`.
    let stand = tutor.frei_stand.load(Ordering::SeqCst);
    let _ = merke(
        tutor,
        vault,
        stand,
        jetzt,
        bitte,
        "",
        LEHR_MODELL,
        LEHR_AUFWAND,
        None,
    );
    // A log line that cannot be written must not cost him his question.
    let kachel = k
        .brett
        .as_ref()
        .and_then(|b| bretter::fuer_tutor(vault, &b.id).ok())
        .and_then(|kopf| {
            bretter::protokoll::unterbrochen(vault, &kopf, Some(frage), jetzt)
                .ok()
                .flatten()
        });
    // In a lesson the step goes on with his „Weiter“, not by itself (test point 8); a dot whose
    // round he cut off before its block the tutor still draws (the core tells, `nur_zeigen`).
    if lektion
        && k.brett
            .as_ref()
            .is_some_and(|b| bretter::plan::nur_zeigen(vault, &b.id).unwrap_or(false))
    {
        let anker = k.brett.as_ref().and_then(|b| {
            bretter::plan::seitenast_anker(vault, &b.id, None, None)
                .ok()
                .flatten()
        });
        k.zwischenfrage = Some(match &anker {
            Some(a) => bretter::plan::zwischenfrage_mit_anker(a),
            None => bretter::plan::ZWISCHENFRAGE.into(),
        });
        k.seitenast = anker.map(Box::new);
        return;
    }
    let mut zeile = bretter::protokoll::zwischenfrage(bitte, kachel.as_deref());
    // Else the answer in between is a block of a minute (Gesamtblick 0.6, 7).
    zeile.push_str(
        "Die Antwort auf die Zwischenfrage ist höchstens zwei Schritte auf dem Whiteboard \
         oder ein Satz im Chat.\n",
    );
    k.zwischenfrage = Some(zeile);
}

/// A question he typed while a lesson runs and no round did (test point 8): the board plays no
/// more or has stopped, so the app wrote no `wb_unterbrochen`. Written here, then the core lets
/// the tutor only point (`bretter::plan::nur_zeigen`).
fn mitten_in_der_lektion(
    vault: &Vault,
    k: &mut FreiKontext,
    frage: &str,
    jetzt: DateTime<FixedOffset>,
) {
    let Some(kopf) = k
        .brett
        .as_ref()
        .and_then(|b| bretter::fuer_tutor(vault, &b.id).ok())
    else {
        return;
    };
    // Once, and only on a dot with a block: one without is still to be drawn, then his question
    // is an ordinary one. A log line that cannot be written must not cost him his question.
    let mut nur_zeigen = bretter::plan::nur_zeigen(vault, &kopf.id).unwrap_or(false);
    if !nur_zeigen && bretter::plan::punkt_hat_block(vault, &kopf.id).unwrap_or(false) {
        let _ = bretter::protokoll::unterbrochen(vault, &kopf, Some(frage), jetzt);
        nur_zeigen = bretter::plan::nur_zeigen(vault, &kopf.id).unwrap_or(false);
    }
    if nur_zeigen {
        let anker = bretter::plan::seitenast_anker(vault, &kopf.id, None, None)
            .ok()
            .flatten();
        k.zwischenfrage = Some(match &anker {
            Some(a) => bretter::plan::zwischenfrage_mit_anker(a),
            None => bretter::plan::ZWISCHENFRAGE.into(),
        });
        k.seitenast = anker.map(Box::new);
    }
}

/// FX4: what he types while an exercise is at a part with its sheet is a question in between (his
/// start and his lines go other ways, `tutor_uebung`). Logged as `wb_unterbrochen`, so a tile the
/// tutor orders for it lies beside the sheet with his words (`bretter::uebung::frage_blatt`).
fn mitten_in_der_uebung(
    vault: &Vault,
    k: &mut FreiKontext,
    frage: &str,
    jetzt: DateTime<FixedOffset>,
) {
    let Some(kopf) = k
        .brett
        .as_ref()
        .and_then(|b| bretter::fuer_tutor(vault, &b.id).ok())
    else {
        return;
    };
    if !matches!(bretter::uebung::frage_blatt(vault, &kopf.id), Ok(Some(_))) {
        return;
    }
    // A log line that cannot be written must not cost him his question.
    let _ = bretter::protokoll::unterbrochen(vault, &kopf, Some(frage), jetzt);
    k.zwischenfrage = Some(bretter::uebung::ZWISCHENFRAGE.into());
}

/// Validates `erklaer_ort` against the running plan on `k.brett` and injects
/// `erklaer::befehl::kontext` into `k.zwischenfrage` so the tutor knows visible parts, sliders,
/// and exact `(plan, punkt, zeile)` for `erklaer_befehl` (Karte 3323). Invalid or foreign
/// coordinates are cleared so the turn never exposes `erklaer_befehl` for another plan.
fn erklaer_zwischenfrage(vault: &Vault, k: &mut FreiKontext) {
    let Some((plan, punkt, zeile)) = k
        .erklaer_ort
        .as_deref()
        .map(|o| (o.plan.clone(), o.punkt, o.zeile))
    else {
        return;
    };
    let plan_passt = !plan.is_empty()
        && k.brett
            .as_ref()
            .and_then(|b| bretter::plan::stand(vault, &b.id).ok().flatten())
            .is_some_and(|st| {
                !st.fertig && (st.plan == plan || st.abschnitte.as_deref() == Some(plan.as_str()))
            });
    if !plan_passt {
        k.erklaer_ort = None;
        return;
    }
    match lern_core::erklaer::befehl::kontext(vault, &plan, punkt, zeile) {
        Ok(text) => match &mut k.zwischenfrage {
            Some(bestehend) => {
                if !bestehend.ends_with('\n') {
                    bestehend.push('\n');
                }
                bestehend.push_str(&text);
            }
            None => k.zwischenfrage = Some(text),
        },
        Err(_) => k.erklaer_ort = None,
    }
}

/// Single-pass snapshot of board protocol counters for one turn (Karte 3355): avoids reading the
/// board JSONL log twice before and twice after each turn.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct BrettLogSnapshot {
    /// Blocks with at least one pointer (`wb_block` with non-empty `zeiger`, Z3-K, test point 8).
    bloecke_mit_zeiger: usize,
    /// `wb_kachel` events (uncover/tafel/swap) so `kachel_zeigen` always notifies the whiteboard.
    kachel_aktionen: usize,
}

impl BrettLogSnapshot {
    fn laden(vault: &Vault, brett: &str) -> Self {
        let Ok(log) = bretter::protokoll::lesen(vault, Some(brett)) else {
            return Self::default();
        };
        Self::aus_protokoll(&log)
    }

    fn aus_protokoll(log: &[serde_json::Map<String, serde_json::Value>]) -> Self {
        let mut snap = Self::default();
        for e in log {
            match e.get("art").and_then(serde_json::Value::as_str) {
                Some("wb_block") => {
                    if e.get("schritte")
                        .and_then(serde_json::Value::as_array)
                        .into_iter()
                        .flatten()
                        .any(|s| s["zeiger"].as_array().is_some_and(|z| !z.is_empty()))
                    {
                        snap.bloecke_mit_zeiger += 1;
                    }
                }
                Some("wb_kachel") => {
                    snap.kachel_aktionen += 1;
                }
                _ => {}
            }
        }
        snap
    }
}

/// His typed question on a board where a lesson runs is one in between.
fn in_der_lektion(vault: &Vault, k: &FreiKontext, getippt: bool) -> bool {
    getippt
        && k.brett
            .as_ref()
            .is_some_and(|b| bretter::plan::zwischenfrage_moeglich(vault, &b.id).unwrap_or(false))
}

/// „hä?“ / „verstehe ich nicht“ opens the question slip before `in_der_lektion` runs, so answer
/// tiles are allowed even during a lesson (0.8, I2; the rule is `zettel::bei_verwirrung_oeffnen`).
fn verwirrung_oeffnen(
    vault: &Vault,
    k: &FreiKontext,
    frage: &str,
    getippt: bool,
    jetzt: DateTime<FixedOffset>,
) -> bool {
    getippt
        && k.brett
            .as_ref()
            .and_then(|b| bretter::fuer_tutor(vault, &b.id).ok())
            .is_some_and(|kopf| {
                bretter::zettel::bei_verwirrung_oeffnen(vault, &kopf.id, frage, jetzt)
                    .unwrap_or(false)
            })
}

/// `lauf`, unless "Abbrechen" or a question in between ends it first: then it stops where it is.
/// The paid call in flight is then billed with what streamed so far (`lern_ki_http::bezahlt`).
async fn bis_abbruch<T>(
    abbruch: &mut tokio::sync::watch::Receiver<()>,
    lauf: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    tokio::select! {
        a = lauf => a,
        _ = abbruch.changed() => Err(ABGEBROCHEN.into()),
    }
}

fn austausch(a: &[ChatAustausch]) -> Vec<Austausch> {
    a.iter()
        .map(|a| Austausch {
            frage: a.frage.clone(),
            antwort: a.antwort.clone(),
        })
        .collect()
}

/// Maximum prior exchanges included on the fastpath (`pfad.mini_kontext`, Karte 3355).
pub(crate) const MINI_MAX_VERLAUF: usize = 6;

/// Like [`fuer_modell`], capped to the last `limit` exchanges.
pub(crate) fn fuer_modell_mit_limit(verlauf: &[ChatAustausch], limit: usize) -> Vec<Austausch> {
    austausch(&verlauf[verlauf.len().saturating_sub(limit)..])
}

/// What goes along with a question: the last few exchanges, however long the chat. A long chat is
/// shown whole, but it must not make every further question more expensive.
pub(crate) fn fuer_modell(verlauf: &[ChatAustausch]) -> Vec<Austausch> {
    fuer_modell_mit_limit(verlauf, FREI_MAX_VERLAUF)
}

/// Keeps the answer and saves it. `stand` is the chat at the start of the turn: if it was left since
/// (another vault), this answer belongs to none that is open. A whiteboard the tutor made since
/// `seit`, the start of the turn, becomes the one of this chat (test point 11).
#[allow(clippy::too_many_arguments)]
pub(crate) fn merke(
    tutor: &TutorState,
    vault: &Vault,
    stand: u64,
    seit: DateTime<FixedOffset>,
    frage: &str,
    antwort: &str,
    modell: &str,
    aufwand: &str,
    messung: Option<&Messung>,
) -> Result<(), String> {
    if stand == KEIN_CHAT {
        return Ok(());
    }
    let mut chat = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
    if tutor.frei_stand.load(Ordering::SeqCst) != stand {
        return Ok(());
    }
    // Before the answer, so the first `tutor_start` names it. The answer is saved either way.
    let gebunden = chat.zum_neuen_whiteboard(vault, seit);
    chat.antwort(vault, frage, antwort, modell, aufwand, messung)
        .and(gebunden)
        .map_err(|e| e.to_string())
}

/// [`merke`], then the line `tutor` of the answer with its model, effort and prompt, on every
/// connection (test point 50; Z2, Z-E8).
#[allow(clippy::too_many_arguments)]
pub(crate) fn merke_mit_aufruf(
    tutor: &TutorState,
    vault: &Vault,
    stand: u64,
    seit: DateTime<FixedOffset>,
    frage: &str,
    antwort: &str,
    modell: &str,
    aufwand: &str,
    messung: &Messung,
) -> Result<(), String> {
    if stand == KEIN_CHAT {
        return Ok(());
    }
    merke(
        tutor,
        vault,
        stand,
        seit,
        frage,
        antwort,
        modell,
        aufwand,
        Some(messung),
    )?;
    let chat = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
    if tutor.frei_stand.load(Ordering::SeqCst) != stand {
        return Ok(());
    }
    let version = skills::version_von(&skills::waehle(skills::FREI));
    chat.aufruf_festhalten(vault, modell, aufwand, version)
        .map_err(|e| e.to_string())
}

/// How the turn that began at `beginn` went, for its line in the chat (0.8, S1).
pub(crate) fn gemessen(
    beginn: Instant,
    erstes_wort: Option<Instant>,
    werkzeug_runden: u32,
) -> Messung {
    let ms = |bis: Instant| u32::try_from((bis - beginn).as_millis()).unwrap_or(u32::MAX);
    Messung {
        zeiten: true,
        gemeldet: None,
        dauer_ms: ms(Instant::now()),
        erstes_wort_ms: erstes_wort.map(ms),
        werkzeug_runden,
        aufrufe: Vec::new(),
        runden: Vec::new(),
        erste_kachel_ms: None,
        ..Messung::default()
    }
}

/// The clock of one turn for its line `Tutor-Latenz` in `app.log` (HOT2710): it starts with the
/// click, so waiting for the slot and the router count too.
pub(crate) struct Phasen {
    pub(crate) beginn: Instant,
    router_ms: u32,
    retrieval_ms: u32,
    pre_retrieval: Option<String>,
    index_extern_aktuell: bool,
    /// The provider answered: head of the response, or first line of the CLI.
    verbunden: std::sync::Arc<std::sync::OnceLock<Instant>>,
    /// Monotonic heartbeat counter shared with `TutorState` (#3090).
    aktivitaet: Option<std::sync::Arc<std::sync::atomic::AtomicU64>>,
    /// App data directory (`app_daten/`) for `Werkzeuge::mit_app_daten` (Karte 3565).
    app_daten: Option<std::path::PathBuf>,
}

impl Phasen {
    fn neu(beginn: Instant, router_ms: u32) -> Self {
        Self {
            beginn,
            router_ms,
            retrieval_ms: 0,
            pre_retrieval: None,
            index_extern_aktuell: false,
            verbunden: Default::default(),
            aktivitaet: None,
            app_daten: None,
        }
    }

    pub(crate) fn mit_retrieval(
        mut self,
        retrieval_ms: u32,
        pre_retrieval: Option<String>,
    ) -> Self {
        self.retrieval_ms = retrieval_ms;
        self.pre_retrieval = pre_retrieval;
        self
    }

    pub(crate) fn mit_index_extern_aktuell(mut self, aktuell: bool) -> Self {
        self.index_extern_aktuell = aktuell;
        self
    }

    pub(crate) fn pre_retrieval(&self) -> Option<&str> {
        self.pre_retrieval.as_deref()
    }

    fn mit_aktivitaet(mut self, aktivitaet: std::sync::Arc<std::sync::atomic::AtomicU64>) -> Self {
        self.aktivitaet = Some(aktivitaet);
        self
    }

    fn mit_app_daten(mut self, app_daten: Option<std::path::PathBuf>) -> Self {
        self.app_daten = app_daten;
        self
    }

    /// The heartbeat of the stream; its first beat is the moment the provider answered.
    pub(crate) fn puls(&self, kanal: &Channel<TutorStueck>) -> lern_ki_http::Lebenszeichen {
        let verbunden = std::sync::Arc::clone(&self.verbunden);
        let aktivitaet = self.aktivitaet.clone();
        let puls = lebenszeichen_ueber_api(kanal);
        std::sync::Arc::new(move || {
            verbunden.get_or_init(Instant::now);
            if let Some(a) = &aktivitaet {
                a.fetch_add(1, Ordering::Relaxed);
            }
            puls();
        })
    }

    /// `router`, `retrieval` and `vorbereitung` are what the app itself takes before the request,
    /// `verbindung` runs from the request to the provider's first sign (connecting included),
    /// `erstes_token` and `gesamt` count from the click.
    fn zeile(&self, m: &Messung) -> String {
        let ms = |w: Option<u32>| w.map_or("-".into(), |w| format!("{w}ms"));
        let vorlauf = m.kontext_ms.unwrap_or(0);
        let verbindung = self.verbunden.get().map(|t| {
            u32::try_from((*t - self.beginn).as_millis())
                .unwrap_or(u32::MAX)
                .saturating_sub(vorlauf)
        });
        format!(
            "router={}ms retrieval={}ms vorbereitung={}ms verbindung={} erstes_token={} gesamt={}ms werkzeugrunden={}",
            self.router_ms,
            self.retrieval_ms,
            vorlauf
                .saturating_sub(self.router_ms)
                .saturating_sub(self.retrieval_ms),
            ms(verbindung),
            ms(m.erstes_wort_ms),
            m.dauer_ms,
            m.werkzeug_runden,
        )
    }

    pub(crate) fn logge(&self, vault: &Vault, modell: &str, aufwand: &str, m: &Messung) {
        lern_core::applog::schreibe(
            vault,
            "Tutor-Latenz",
            &format!("{} modell={modell} aufwand={aufwand}", self.zeile(m)),
        );
    }
}

/// The panel and what it runs on: "Claude-Abo · Opus 5.5", quietly next to the talk.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FreiStand {
    #[serde(flatten)]
    pub panel: PanelStand,
    pub verbindung: Option<String>,
    /// The running question can be ended (0.6, K3: on every connection).
    pub abbrechbar: bool,
    /// Stable ID of the active free chat in the log (`None` before its first persisted exchange).
    pub chat_id: Option<String>,
    /// Which model answered each exchange of `verlauf`, from the log (MA2), so every answer shows
    /// it again after a restart; none for one written before the log had it.
    pub meldungen: Vec<Option<Modellmeldung>>,
}

/// Ready or grey, and the exchanges so far, on the connection of the free tutor.
#[tauri::command]
pub async fn tutor_frei_stand(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
) -> Result<FreiStand, String> {
    let vault = aktueller_vault(&state).ok();
    let v = verbindungen::fuer(&app, Tutor::Frei);
    let mut panel = match &v {
        Err(grund) => {
            let mut s =
                tutor
                    .panel
                    .stand(vault.as_ref(), false, None, LEHR_MODELL, FREI_MAX_TOKENS);
            s.bereit = false;
            s.grund = Some(grund.clone());
            s
        }
        #[cfg(feature = "abo-motor")]
        Ok(v) if v.art == ART_ABO => crate::abo_motor::stand(&tutor, vault.as_ref()),
        Ok(v) if v.art == ART_OPENAI_ABO => {
            let da = verbindungen::chatgpt_may_be_signed_in();
            stand_ohne_kosten(&tutor, vault.as_ref(), v, da, NEU_ANMELDEN)
        }
        Ok(v) if v.art == ART_EIGENER_SERVER => {
            let da = verbindungen::key_may_exist(v);
            stand_ohne_kosten(&tutor, vault.as_ref(), v, da, OHNE_KEY)
        }
        Ok(v) => tutor.panel.stand(
            vault.as_ref(),
            verbindungen::key_may_exist(v),
            None,
            &v.modelle.schnell,
            FREI_MAX_TOKENS,
        ),
    };
    let (chat_id, verlauf, meldungen) = {
        let chat = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
        (
            chat.id().map(|id| id.to_string()),
            austausch(chat.verlauf()),
            chat.verlauf().iter().map(|a| a.meldung.clone()).collect(),
        )
    };
    panel.verlauf = verlauf;
    panel.grund = crate::tutor::grund_lokal(&state, panel.grund);
    Ok(FreiStand {
        chat_id,
        meldungen,
        panel,
        verbindung: v.as_ref().ok().map(|v| bezeichnung(v, &v.modelle.schnell)),
        abbrechbar: v.is_ok(),
    })
}

/// State of a connection without cost per call; `fehlt` is the reason while `da` is false.
fn stand_ohne_kosten(
    tutor: &TutorState,
    vault: Option<&Vault>,
    v: &Verbindung,
    da: bool,
    fehlt: &str,
) -> PanelStand {
    let mut stand = tutor
        .panel
        .stand(vault, da, None, &v.modelle.schnell, FREI_MAX_TOKENS);
    if vault.is_some() {
        stand.budget = None;
        if !da {
            stand.grund = Some(fehlt.to_string());
        } else if stand.grund.as_deref() == Some(OHNE_BUDGET) {
            stand.bereit = true;
            stand.grund = None;
        }
    }
    stand
}

/// A finished question: the words, and what came as cards.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FreiErgebnis {
    pub text: String,
    pub abgelehnt: bool,
    pub kosten_usd: f64,
    pub warnungen: Vec<String>,
    pub karten: Vec<KlickKarte>,
    pub vorhaben: Vec<Vorhaben>,
    /// The model that answered, as the connection reported it (MA1).
    pub meldung: Modellmeldung,
    /// Concrete stop reason or abort cause for backend preparation diagnostics (VR1821).
    #[serde(skip)]
    pub(crate) stop_grund: Option<String>,
}

/// Which model a free-tutor round runs on (0.8, S2): strong for preparing, fast for talking.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Zweck {
    Gespraech,
    Vorbereiten,
    /// KW6: the second call that draws a tile while the tutor answers. Runs on the connection and
    /// model of preparing (strong, not fast) until MR1 gives the role a pick of its own; it keeps
    /// no chat of its own and takes none of the tutor's slot.
    Bauen,
}

pub(crate) fn max_tokens_fuer(zweck: Zweck) -> u32 {
    match zweck {
        Zweck::Gespraech => FREI_MAX_TOKENS,
        Zweck::Vorbereiten | Zweck::Bauen => VORBEREITEN_MAX_TOKENS,
    }
}

fn kurz_detail(eingabe: &serde_json::Value, keys: &[&str]) -> Option<String> {
    let roh = keys
        .iter()
        .find_map(|k| eingabe.get(*k).and_then(serde_json::Value::as_str))?;
    let sauber = roh.split_whitespace().collect::<Vec<_>>().join(" ");
    if sauber.is_empty() {
        return None;
    }
    let mut gekuerzt: String = sauber.chars().take(36).collect();
    if sauber.chars().count() > 36 {
        gekuerzt.push('…');
    }
    Some(gekuerzt)
}

fn mit_detail(basis: &str, eingabe: &serde_json::Value, keys: &[&str]) -> String {
    match kurz_detail(eingabe, keys) {
        Some(detail) => format!("{basis}: {detail}"),
        None => basis.to_string(),
    }
}

/// Live progress label for a tool call during preparation (0.8.14, LZ1; #3087).
pub(crate) fn werkzeug_aktion(
    name: &str,
    eingabe: &serde_json::Value,
    kachel_nr: &mut usize,
) -> Option<String> {
    match name {
        "erklaer_bauen" => {
            *kachel_nr += 1;
            Some(format!("Kachel {} bauen", *kachel_nr))
        }
        "drehbuch_schreiben" => eingabe
            .get("punkt")
            .and_then(serde_json::Value::as_u64)
            .map(|p| format!("Schritt {} schreiben", p + 1))
            .or_else(|| Some("Drehbuch schreiben".into())),
        "datei_lesen" => Some("Quelle lesen".into()),
        "plot_spec_schreiben" => Some(mit_detail("Plot-Spec schreiben", eingabe, &["name"])),
        "plot_ergebnis_lesen" => Some(mit_detail("Plot-Ergebnis lesen", eingabe, &["name"])),
        "datei_finden" => Some(mit_detail("Quelle suchen", eingabe, &["text"])),
        "dateien_ordner" => Some("Ordner prüfen".into()),
        "lernstand" => Some("Assembler · Lernstand abfragen".into()),
        "suche" => Some(mit_detail("Assembler · Suche", eingabe, &["text", "frage"])),
        "web_suche" => Some(mit_detail("Web-Suche", eingabe, &["anfrage"])),
        "lies" => Some("Assembler · Notiz lesen".into()),
        "cortex_zettel" | "cortex_frage" => Some(mit_detail(
            "Assembler · Cortex-Wissen prüfen",
            eingabe,
            &["thema"],
        )),
        "cortex_lernregeln" => Some("Assembler · Lernregeln laden".into()),
        "tutor_brain" => Some("Assembler · Lernstand & Thema laden".into()),
        "tutor_anleitung" => Some("Assembler · Anleitung laden".into()),
        "plan_lesen" => Some("Assembler · Lernplan prüfen".into()),
        "vorlesungen" | "vorlesung_lesen" => Some("Assembler · Vorlesung prüfen".into()),
        "faecher" => Some("Assembler · Fächer prüfen".into()),
        "tafeln" => Some("Assembler · Tafeln prüfen".into()),
        "faehigkeit_holen" => Some(mit_detail("Assembler · Werkzeug laden", eingabe, &["name"])),
        "denker_fragen" => Some("Vertieft planen".into()),
        "brett_block" => Some("Kachel schreiben".into()),
        "kachel_zeigen" => eingabe
            .get("nummer")
            .and_then(serde_json::Value::as_u64)
            .map(|n| format!("Kachel {n} aufdecken"))
            .or_else(|| Some("Kachel aufdecken".into())),
        _ => None,
    }
}

struct MeldenderKasten<'a> {
    innen: TutorKasten,
    kanal: &'a Channel<TutorStueck>,
    kachel_nr: usize,
    live: Option<&'a crate::live::LiveState>,
    /// When the first tile of the turn stood on the board (TW2).
    erste_kachel: &'a ErsteKachel,
    aktivitaet: &'a std::sync::atomic::AtomicU64,
}

/// When the first tile of a turn stood on the board, by the finished call or ahead of it (TW2).
type ErsteKachel = std::sync::Mutex<Option<Instant>>;

/// Minimum interval between stream heartbeat events sent to the frontend (LV1982).
pub(crate) const LEBENSZEICHEN_ABSTAND: std::time::Duration = std::time::Duration::from_secs(10);

/// Throttles stream heartbeat callbacks so bursts of thinking/tool-JSON chunks send at most one
/// signal per `abstand`, while the first event resets silence immediately (LV1982).
fn lebenszeichen_mit<F>(abstand: std::time::Duration, senden: F) -> lern_ki_http::Lebenszeichen
where
    F: Fn() + Send + Sync + 'static,
{
    let letzter = std::sync::Mutex::new(None::<Instant>);
    std::sync::Arc::new(move || {
        let mut s = letzter.lock().unwrap_or_else(|e| e.into_inner());
        let jetzt = Instant::now();
        if s.is_none_or(|t| jetzt.duration_since(t) >= abstand) {
            *s = Some(jetzt);
            senden();
        }
    })
}

/// Sends a lightweight `TutorStueck { lebt: true }` at most every [`LEBENSZEICHEN_ABSTAND`] while
/// SSE or CLI stream events arrive (LV1982).
fn lebenszeichen_ueber_api(kanal: &Channel<TutorStueck>) -> lern_ki_http::Lebenszeichen {
    let kanal = kanal.clone();
    lebenszeichen_mit(LEBENSZEICHEN_ABSTAND, move || {
        let _ = kanal.send(TutorStueck {
            lebt: true,
            ..TutorStueck::default()
        });
    })
}

/// Mitspielen over the API (TW2): each step of a `brett_block` call that is complete in the stream
/// is checked and placed like the real call, written by nobody (`brett_vorschau`), and goes to the
/// window, as over the subscription (`abo_motor`). The real call takes over when it is done; what it
/// would refuse never shows.
fn vorab_ueber_api(
    vault: &Vault,
    kanal: &Channel<TutorStueck>,
    erste_kachel: std::sync::Arc<ErsteKachel>,
) -> lern_ki_http::Vorab {
    let kanal = kanal.clone();
    // Call ID, preview ID, steps sent; the tools sit in the lock too, the hook is shared.
    let stand = std::sync::Mutex::new((
        lern_mcp::Werkzeuge::new(vault.clone()),
        String::new(),
        String::new(),
        0usize,
    ));
    std::sync::Arc::new(move |id: &str, json: &str| {
        let Some(aufruf) = bretter::vorab::vorab(json) else {
            return;
        };
        let n = aufruf["block"]["schritte"].as_array().map_or(0, Vec::len);
        let mut s = stand.lock().unwrap_or_else(|e| e.into_inner());
        if s.1 != id {
            s.1 = id.to_string();
            s.2 = Id::new().to_string();
            s.3 = 0;
        }
        if n <= s.3 {
            return;
        }
        let Ok((brett, mut block)) = s.0.brett_vorschau(&aufruf) else {
            return;
        };
        block.id = s.2.clone();
        let gesendet = kanal
            .send(TutorStueck {
                vorschau: Some(serde_json::json!({"stand": brett, "block": block})),
                ..TutorStueck::default()
            })
            .is_ok();
        if gesendet {
            s.3 = n;
            erste_kachel
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get_or_insert_with(Instant::now);
        }
    })
}

impl lern_core::dialog::Werkzeugkasten for MeldenderKasten<'_> {
    fn werkzeuge(&self) -> Vec<lern_core::dialog::WerkzeugDef> {
        self.innen.werkzeuge()
    }

    fn ausfuehren(
        &mut self,
        aufruf: &lern_core::dialog::WerkzeugAufruf,
    ) -> lern_core::dialog::Ergebnis {
        self.aktivitaet.fetch_add(1, Ordering::Relaxed);
        if let Some(aktion) = werkzeug_aktion(&aufruf.name, &aufruf.eingabe, &mut self.kachel_nr) {
            let _ = self.kanal.send(TutorStueck {
                aktion: Some(aktion),
                ..TutorStueck::default()
            });
        }
        let start = Instant::now();
        let ergebnis = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            self.innen.ausfuehren(aufruf)
        })) {
            Ok(e) => e,
            Err(payload) => {
                let grund = if let Some(s) = payload.downcast_ref::<&str>() {
                    (*s).to_string()
                } else if let Some(s) = payload.downcast_ref::<String>() {
                    s.clone()
                } else {
                    "unbekannter Fehler".to_string()
                };
                lern_core::dialog::Ergebnis {
                    text: format!("Interner Werkzeugfehler in `{}`: {grund}", aufruf.name),
                    fehler: true,
                }
            }
        };
        if aufruf.name == "brett_block" && !ergebnis.fehler {
            self.erste_kachel
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get_or_insert_with(Instant::now);
        }
        if let Some(live) = self.live {
            live.merke_werkzeug(aufruf.name.clone(), start.elapsed().as_millis() as u64);
        }
        self.aktivitaet.fetch_add(1, Ordering::Relaxed);
        ergebnis
    }
}

type DenkerBau =
    Box<dyn FnOnce(&str) -> Result<verbindungen::Motor, lern_ki_http::HttpFehler> + Send>;

fn denker_vorbereiten(
    v: &Verbindung,
    modell: &str,
    zweck: Zweck,
    daten: &std::path::Path,
    geheimnis: Option<&str>,
    #[cfg(feature = "abo-motor")] abo: &std::sync::Arc<crate::abo_motor::AboState>,
) -> (Option<String>, Option<DenkerBau>) {
    let Some(dm) = denker_modell_aus(v, modell, zweck) else {
        return (None, None);
    };
    let Some(secret) = geheimnis.map(str::to_string) else {
        return (None, None);
    };
    let v = v.clone();
    let daten = daten.to_path_buf();
    #[cfg(feature = "abo-motor")]
    let abo = std::sync::Arc::clone(abo);
    let bau: DenkerBau = Box::new(move |ziel_modell: &str| {
        verbindungen::motor_aus_geheimnis(
            &v,
            ziel_modell.to_string(),
            lern_agent::DENKER_AUFWAND,
            FREI_MAX_TOKENS,
            Some(secret),
            &daten,
            #[cfg(feature = "abo-motor")]
            &abo,
        )
        .map_err(lern_ki_http::HttpFehler::Motor)
    });
    (Some(dm), Some(bau))
}

struct DenkerBruecke<'a, A, F> {
    vault: &'a Vault,
    sitzung: Option<Id>,
    prompt_version: u32,
    denker_modell: String,
    wache: lern_agent::DenkerWache,
    anbieter_bau: Option<F>,
    warnungen: Vec<String>,
    live: Option<&'a crate::live::LiveState>,
    _marker: std::marker::PhantomData<fn() -> A>,
}

impl<A, F> ZusatzWerkzeug for DenkerBruecke<'_, A, F>
where
    A: Anbieter + Send + Sync,
    F: FnOnce(&str) -> Result<A, lern_ki_http::HttpFehler> + Send,
{
    fn def(&self) -> lern_core::dialog::WerkzeugDef {
        lern_agent::denker_werkzeug_def()
    }

    fn ausfuehren<'a>(
        &'a mut self,
        eingabe: &'a serde_json::Value,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = (lern_core::dialog::Ergebnis, f64)> + Send + 'a>,
    > {
        Box::pin(async move {
            let start = Instant::now();
            let (ergebnis, kosten) = lern_agent::frage_denker(
                self.vault,
                self.sitzung,
                self.prompt_version,
                eingabe,
                Some(self.denker_modell.as_str()),
                &self.wache,
                &mut self.anbieter_bau,
                &mut self.warnungen,
            )
            .await;
            if let Some(live) = self.live {
                live.merke_werkzeug(
                    lern_agent::DENKER_WERKZEUG.into(),
                    start.elapsed().as_millis() as u64,
                );
            }
            (ergebnis, kosten)
        })
    }
}

/// Connection, model and effort of a round: his pick for the lesson when it prepares one (MW1),
/// else the stored choice of the purpose.
pub(crate) fn lauf_aus(
    ordner: &std::path::Path,
    zweck: Zweck,
    wahl: Option<&verbindungen::LektionModell>,
) -> Result<(Verbindung, String, String), String> {
    match (zweck, wahl) {
        (Zweck::Vorbereiten, Some(w)) => verbindungen::vorbereiten_einmal_aus(ordner, w),
        _ => {
            let (v, m) = modell_aus(ordner, zweck)?;
            Ok((v, m, aufwand_aus(ordner, zweck)))
        }
    }
}

/// KW6: the call of the role „bauen“ for one order of the board `brett`: the same tools and texts
/// as a turn of the tutor, the model of the role, no chat, no slot of the tutor and a cut-off of
/// its own. `text` is what `bretter::bau::bau_text` tells it. Nothing is streamed: the tile
/// shows when its block is in the log.
pub(crate) async fn runde_bauen(
    app: &tauri::AppHandle,
    vault: Vault,
    brett: &str,
    text: String,
    abbruch: &mut tokio::sync::watch::Receiver<()>,
    #[cfg(feature = "abo-motor")] abo: std::sync::Arc<crate::abo_motor::AboState>,
) -> Result<(), String> {
    let tutor = app.state::<TutorState>();
    let kontext = FreiKontext {
        ansicht: TUTOR.into(),
        brett: Some(BrettSicht {
            id: brett.to_string(),
            schritt: None,
            schritte: 0,
            kisten: Default::default(),
        }),
        ..FreiKontext::default()
    };
    let nichts = Channel::new(|_| Ok(()));
    let kein_bild = BrettBildStatus::new();
    let index_extern_aktuell = app.try_state::<AppState>().is_some_and(|s| {
        s.such_index
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    });
    let a = Box::pin(runde_frei(
        app,
        &tutor,
        vault,
        text,
        false,
        Zweck::Bauen,
        kontext,
        Vec::new(),
        Some(&kein_bild),
        nichts,
        abbruch,
        false,
        None,
        &Phasen::neu(Instant::now(), 0)
            .mit_index_extern_aktuell(index_extern_aktuell)
            .mit_app_daten(crate::sicherung::daten_ordner(app).ok()),
        #[cfg(feature = "abo-motor")]
        Some(abo),
    ))
    .await?;
    if a.abgelehnt {
        return Err("Das Modell lehnte den Auftrag ab.".into());
    }
    Ok(())
}

/// One question, on a click of the learner, on the connection of the free tutor. Shares the one
/// slot of all paid calls. Sent while another free question runs, it cuts that one off (0.6, K3):
/// the tutor answers it and goes on from there by himself.
#[tauri::command]
pub async fn tutor_frei_frage(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    frage: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    bilder: Option<Vec<korrektur::BildAnhang>>,
) -> Result<FreiErgebnis, String> {
    crate::inspektor::messe_async(
        crate::inspektor::TraceKategorie::Llm,
        "tutor_frei_frage",
        async {
            if let Ok(vault) = aktueller_vault(&state) {
                crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
                lern_core::absturz::setze_breadcrumb(&vault, "tutor_runde");
            }
            let fotos = korrektur::bild_anhaenge_pruefen(&bilder.unwrap_or_default())
                .map_err(|e| e.to_string())?;
            Box::pin(frage_runde_mit_bildern(
                app,
                state,
                &tutor,
                frage,
                kontext,
                kanal,
                true,
                Zweck::Gespraech,
                fotos,
            ))
            .await
        },
    )
    .await
}

/// One round of the free tutor; `getippt` when the question is his, not an order of the core.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn frage_runde(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: &TutorState,
    frage: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    getippt: bool,
    zweck: Zweck,
) -> Result<FreiErgebnis, String> {
    Box::pin(frage_runde_mit_bildern(
        app,
        state,
        tutor,
        frage,
        kontext,
        kanal,
        getippt,
        zweck,
        Vec::new(),
    ))
    .await
}

fn vault_fuer_runde(state: &AppState) -> Result<Vault, String> {
    let vault = aktueller_vault(state)?;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    Ok(vault)
}

/// Like [`frage_runde`], with additional Vision image attachments (e.g. image sources of a lesson
/// or exercise, #2013).
#[allow(clippy::too_many_arguments)]
pub(crate) async fn frage_runde_mit_bildern(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: &TutorState,
    frage: String,
    mut kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    getippt: bool,
    zweck: Zweck,
    mut bilder: Vec<korrektur::Foto>,
) -> Result<FreiErgebnis, String> {
    // Everything of the turn counts, the slot, the router, the key and the context too (0.8, S1).
    let beginn = Instant::now();
    let vault = vault_fuer_runde(&state)?;
    // RM1: „rede weniger“ holds from this very answer on; a ki.json that cannot be written costs
    // the setting, not the answer.
    if getippt {
        let _ = lern_core::redemenge::befolge(&vault, &frage);
    }
    let (extra, schau_pfad) = match stift_foto(&kontext)? {
        Some(b) => (Some(b), None),
        None if getippt => {
            match schau_foto_mit_pfad(&vault, &kontext, &frage, Local::now().fixed_offset()) {
                Some((pfad, foto)) => (Some(foto), Some(pfad)),
                None => (None, None),
            }
        }
        None => (None, None),
    };
    if let Some(b) = extra {
        bilder.push(b);
    }
    // Remember explicit images before passive whiteboard tiles are considered (Karte 3355).
    kontext.explizite_bilder = !bilder.is_empty();
    // Before the slot, and so let go after it: the question waiting here finds the slot free.
    let runde_stand = tutor.frei_stand.load(Ordering::SeqCst);
    let (mut runde, bitte, mut abbruch) = antreten(tutor).await;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    if verwirrung_oeffnen(
        &vault,
        &kontext,
        &frage,
        getippt,
        Local::now().fixed_offset(),
    ) {
        let _ = app.emit(crate::brett::VERLAUF_EREIGNIS, ());
    }
    let lektion = in_der_lektion(&vault, &kontext, getippt);
    let vorige_abgebrochen = bitte.is_some();
    if let Some(bitte) = bitte {
        dazwischen(
            tutor,
            &vault,
            &mut kontext,
            &bitte,
            &frage,
            lektion,
            Local::now().fixed_offset(),
        );
    } else if lektion {
        mitten_in_der_lektion(&vault, &mut kontext, &frage, Local::now().fixed_offset());
    } else if getippt {
        mitten_in_der_uebung(&vault, &mut kontext, &frage, Local::now().fixed_offset());
    }
    if getippt {
        erklaer_zwischenfrage(&vault, &mut kontext);
    } else {
        kontext.erklaer_ort = None;
    }
    kontext.frei = freie_lage(&vault, &kontext, &frage, getippt, zweck);
    kontext.begleit = begleit_lage_fuer(&kontext, &frage, kontext.frei);
    kontext.schnell = kontext.frei && !lern_agent::ist_fachfrage(&frage);
    kontext.pfad = pfad_fuer_runde(&kontext, zweck, getippt, &frage, kontext.explizite_bilder);
    *runde = Some((runde_stand, frage.clone()));
    // Cut off while it waited for its turn: the question after it takes this one along.
    if abbruch.has_changed().unwrap_or(false) {
        return Err(ABGEBROCHEN.into());
    }
    let bild_status =
        lade_brett_bilder_wenn_noetig(&vault, &kontext, zweck, schau_pfad.as_deref(), &mut bilder);
    drop(schau_pfad);
    // A lesson he chose in the chat (`lektion_starten`, Z2b-K, Z-E1): the app hears of the new line
    // also without a board open, whose watch would tell it.
    // shortcut: reads the whole log of the boards before and after each round; keep a count of
    // `wb_lektion_start` lines if rounds ever wait on it.
    let lektion_vorher = bretter::plan::lektion_im_chat(&vault).ok().flatten();
    let brett_id = kontext.brett.as_ref().map(|b| b.id.clone());
    let brett_vorher = brett_id
        .as_deref()
        .map(|b| BrettLogSnapshot::laden(&vault, b));
    // A question in between he gets a pointer to, from the core if the tutor lays none (Z2b-K, Z3-K, 8).
    let zeigen = kontext
        .zwischenfrage
        .as_deref()
        .is_some_and(|z| z.starts_with(bretter::plan::ZWISCHENFRAGE));
    let gefragt = frage.clone();
    let seit = Local::now().fixed_offset();
    let seit_ms = seit.timestamp_millis();
    let daten = crate::sicherung::daten_ordner(&app)?;
    let mut versucht: Vec<String> = Vec::new();
    let mut ersatz = vorab_ausweichen(
        &daten,
        &vault,
        zweck,
        kontext.modell.as_ref(),
        &mut versucht,
    );
    let mut kosten_cache: Option<lern_core::limit::FallbackKosten> = None;
    let didaktik_aktiv = didaktik_signal_laden(&vault, zweck, getippt, &mut kontext);
    let mut router_ms = 0;
    if router_noetig(&kontext, zweck, &frage) {
        let start = Instant::now();
        let entscheidung =
            Box::pin(bis_abbruch(&mut abbruch, async {
                Ok(crate::ab_training::decision_router_fuer_anfrage(
                    Some(&daten),
                    Some(&vault),
                    &frage,
                )
                .await)
            }))
            .await?;
        router_ms = u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX);
        kontext.vorlage_empfehlung = lern_core::decision_router::empfehlung_text(&entscheidung);
        kontext.router_entscheidung = Some(Box::new(entscheidung));
    }
    let (pre_retrieval, retrieval_ms) = pre_retrieval_laden(
        &vault,
        &state.such_index,
        &kontext,
        zweck,
        &frage,
        kontext::getippt(&frage, getippt),
        Local::now().fixed_offset(),
    );
    let index_extern_aktuell = state
        .such_index
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some();
    let mut ergebnis = loop {
        if abbruch.has_changed().unwrap_or(false) {
            break Err(ABGEBROCHEN.into());
        }
        let r = Box::pin(runde_frei(
            &app,
            tutor,
            vault.clone(),
            frage.clone(),
            getippt,
            zweck,
            kontext.clone(),
            bilder.clone(),
            Some(&bild_status),
            kanal.clone(),
            &mut abbruch,
            vorige_abgebrochen,
            ersatz.as_ref().map(|e| e.id.as_str()),
            &Phasen::neu(beginn, router_ms)
                .mit_retrieval(retrieval_ms, pre_retrieval.clone())
                .mit_index_extern_aktuell(index_extern_aktuell)
                .mit_aktivitaet(std::sync::Arc::clone(&tutor.aktivitaet))
                .mit_app_daten(Some(daten.clone())),
            #[cfg(feature = "abo-motor")]
            None,
        ))
        .await;
        let fehler = r.as_ref().err().cloned();
        let Some(fehler) = fehler else { break r };
        if fehler == ABGEBROCHEN || abbruch.has_changed().unwrap_or(false) {
            break Err(ABGEBROCHEN.into());
        }
        // A turn that hung and then failed is the one worth reading.
        lern_core::applog::schreibe(
            &vault,
            "Tutor-Latenz",
            &format!(
                "router={router_ms}ms retrieval={retrieval_ms}ms gesamt={}ms fehler={}",
                beginn.elapsed().as_millis(),
                lern_core::absturz::redaktiere(&fehler)
            ),
        );
        let kosten = *kosten_cache
            .get_or_insert_with(|| fallback_kosten_aus(&vault, Local::now().fixed_offset()));
        match bei_limit(
            &daten,
            zweck,
            kontext.modell.as_ref(),
            ersatz.as_ref(),
            &fehler,
            kosten,
            &mut versucht,
        ) {
            (Some(weiter), _) => {
                let grund_kurz = match weiter.grund {
                    lern_core::limit::AusweichGrund::Limit => "Limit",
                    lern_core::limit::AusweichGrund::Ausfall => "Ausfall",
                };
                let _ = kanal.send(TutorStueck {
                    aktion: Some(format!(
                        "Ausgewichen auf {} wegen {grund_kurz}",
                        weiter.name
                    )),
                    ..TutorStueck::default()
                });
                ersatz = Some(weiter);
            }
            (None, sperre) => {
                let mut meldung = match &ersatz {
                    Some(e) => e.fehlschlag(&fehler),
                    None => fehler,
                };
                if let Some(sperre) = sperre {
                    meldung = format!("{meldung} {}", sperre.meldung());
                }
                if ersatz.is_some() && meldung != ABGEBROCHEN {
                    lern_core::applog::schreibe(&vault, "Tutor-Ausweichen", &meldung);
                }
                break Err(meldung);
            }
        }
    };
    // Said once in the hint line under the answer (AW1, T6p, KF2389).
    if let (Ok(e), Some(info)) = (&mut ergebnis, &ersatz) {
        let meldung = match info.grund {
            lern_core::limit::AusweichGrund::Limit => {
                format!("Ausgewichen auf {} wegen Limit.", info.name)
            }
            lern_core::limit::AusweichGrund::Ausfall => {
                format!("Ausgewichen auf {} wegen Ausfall.", info.name)
            }
        };
        e.warnungen.insert(0, meldung);
    }
    if ergebnis.is_ok() {
        if let Some(ref sig) = didaktik_aktiv {
            if let Err(err) = lern_core::didaktik_feedback::steuersignal_verbrauchen(
                &vault,
                sig.id,
                sig.rev,
                Local::now().fixed_offset(),
            ) {
                lern_core::applog::schreibe(&vault, "Didaktik-Feedback", &err.to_string());
            }
        }
    }
    if ergebnis.as_ref().err().map(String::as_str) != Some(ABGEBROCHEN) {
        *runde = None;
    }
    // Z4-K, item 5: a new plan proposal on a board with a running lesson hides the old plan from
    // `tutor_lektion_stand` so the proposal card appears without ending the lesson in the log. Any
    // non-proposal answer (e.g. rejecting it) clears the flag and brings the running lesson back.
    let vorschlag_neu = match (&ergebnis, &brett_id) {
        (Ok(e), Some(brett))
            if getippt
                && bretter::plan::ist_vorschlag(&e.text)
                && bretter::plan::laufender_plan(&vault, brett)
                    .ok()
                    .flatten()
                    .is_some() =>
        {
            Some(brett.clone())
        }
        _ => None,
    };
    let vorschlag_geaendert = {
        let mut slot = tutor
            .vorschlag_brett
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let anders = *slot != vorschlag_neu;
        *slot = vorschlag_neu.clone();
        anders
    };
    if vorschlag_geaendert {
        let _ = app.emit(crate::brett::VERLAUF_EREIGNIS, ());
    }
    // FW1: a larger formula he wrote or said in the chat stands on the board too (the core's rule),
    // and is highlighted synchronously if no pointer block or open question owns this turn.
    if let (Ok(e), Some(brett)) = (&mut ergebnis, &brett_id) {
        let angelegt = if vorschlag_neu.is_none() {
            bretter::chat_formel::auflegen_und_zeigen(
                &vault,
                brett,
                &e.text,
                seit,
                Local::now().fixed_offset(),
            )
            .map(|(n, _)| n)
        } else {
            bretter::chat_formel::auflegen(&vault, brett, &e.text, Local::now().fixed_offset())
        };
        match angelegt {
            Ok(0) => {}
            Ok(_) => {
                let _ = app.emit(crate::brett::VERLAUF_EREIGNIS, ());
            }
            Err(f) => e
                .warnungen
                .push(format!("Die Formel ließ sich nicht aufs Brett legen: {f}")),
        }
    }
    let brett_nachher = brett_id
        .as_deref()
        .map(|b| BrettLogSnapshot::laden(&vault, b));
    if let (true, Ok(e), Some(brett), Some(vorher), Some(nachher)) = (
        vorschlag_neu.is_none() && zeigen,
        &ergebnis,
        &brett_id,
        brett_vorher,
        brett_nachher,
    ) {
        if nachher.bloecke_mit_zeiger == vorher.bloecke_mit_zeiger {
            let worte = format!("{gefragt} {}", e.text);
            if matches!(
                bretter::plan::zeige_zwischenfrage(
                    &vault,
                    brett,
                    &worte,
                    Some(seit_ms),
                    Local::now().fixed_offset(),
                ),
                Ok(Some(_))
            ) {
                let _ = app.emit(crate::brett::VERLAUF_EREIGNIS, ());
            }
        }
    }
    let lektion = bretter::plan::lektion_im_chat(&vault).ok().flatten();
    if lektion.is_some() && lektion != lektion_vorher {
        let _ = app.emit(crate::brett::VERLAUF_EREIGNIS, ());
    }
    if kontext.erklaer_ort.is_some()
        || brett_vorher
            .zip(brett_nachher)
            .is_some_and(|(vorher, nachher)| nachher.kachel_aktionen > vorher.kachel_aktionen)
    {
        let _ = app.emit(crate::brett::VERLAUF_EREIGNIS, ());
    }
    // KW6: what the tutor ordered in this turn is built now, after his answer and his pointer; he
    // is free again at once.
    if let Some(brett) = &brett_id {
        crate::bauen::anstossen(&app, &vault, brett);
    }
    ergebnis
}

/// Deterministic 0-ms fastpath/full-path routing decision for typed conversation turns (Karte 3355).
fn pfad_fuer_runde(
    kontext: &FreiKontext,
    zweck: Zweck,
    getippt: bool,
    frage: &str,
    explizite_bilder: bool,
) -> Option<lern_agent::aufwand::PfadEntscheidung> {
    if zweck != Zweck::Gespraech || !getippt {
        return None;
    }
    Some(lern_agent::aufwand::klassifiziere_pfad(
        frage,
        explizite_bilder,
        kontext.zwischenfrage.is_some(),
        false,
    ))
}

/// Loads passive whiteboard image tiles only on full-path conversation turns; skips them on
/// `pfad.mini_kontext` (side-branch questions, hints, short lookups) to avoid Vision uploads and
/// false `Aufwand::Medium` upgrades (Karte 3355).
fn lade_brett_bilder_wenn_noetig(
    vault: &Vault,
    kontext: &FreiKontext,
    zweck: Zweck,
    schau_pfad: Option<&str>,
    bilder: &mut Vec<korrektur::Foto>,
) -> BrettBildStatus {
    if zweck != Zweck::Gespraech || kontext.mini_kontext() {
        return BrettBildStatus::new();
    }
    let schon_nr = bilder.len();
    let schon = schau_pfad.map(|pfad| (pfad, schon_nr));
    let schon_bytes: usize = bilder.iter().map(foto_roh_bytes).sum();
    let (fotos, status) = brett_bilder_laden(vault, kontext, schon, bilder.len(), schon_bytes);
    for (_, foto) in fotos {
        bilder.push(foto);
    }
    status
}

/// Per-turn effort with fastpath support (Karte 3355): explicit user choices and non-conversation
/// purposes keep their stored effort; `auto` uses `pfad.aufwand` on the fastpath (mapping
/// `Minimal` to `"minimal"` only on Google API, `"low"` elsewhere) and `explizite_bilder` instead
/// of passive whiteboard images so board tiles never trigger false `Aufwand::Medium` upgrades.
fn aufwand_fuer_runde(
    v: &Verbindung,
    k: &FreiKontext,
    zweck: Zweck,
    gespeichert: &str,
    frage: &str,
    explizite_bilder: bool,
) -> String {
    let schnell_pfad = (zweck == Zweck::Gespraech
        && gespeichert == verbindungen::FREI_AUFWAND_AUTO)
        .then(|| k.pfad.filter(|p| p.schnell))
        .flatten();
    if let Some(pfad) = schnell_pfad {
        return match pfad.aufwand {
            lern_agent::aufwand::Aufwand::Minimal if v.art == ART_GOOGLE_API => {
                "minimal".to_string()
            }
            lern_agent::aufwand::Aufwand::Minimal => "low".to_string(),
            anderer => anderer.as_str().to_string(),
        };
    }
    runden_aufwand(k, zweck, gespeichert, frage, explizite_bilder)
}

#[allow(clippy::too_many_arguments)]
fn baue_openai_client(
    v: &Verbindung,
    geheimnis: &str,
    modell: &str,
    aufwand: &str,
    max_tokens: u32,
    vault: &Vault,
    kanal: &Channel<TutorStueck>,
    erste_kachel: &std::sync::Arc<ErsteKachel>,
    phasen: &Phasen,
) -> Result<OpenAi, String> {
    let client = if v.art == ART_OPENROUTER {
        let konfig = OpenAiKonfig {
            max_tokens,
            aufwand: Some(aufwand.to_string()),
            ..OpenAiKonfig::openrouter(modell.to_string())
        };
        OpenAi::openrouter(geheimnis, konfig)
    } else if v.art == ART_EIGENER_SERVER {
        OpenAi::eigener_server(v.adresse(), geheimnis, modell, max_tokens)
    } else {
        let konfig = OpenAiKonfig {
            modell: modell.to_string(),
            max_tokens,
            abo: v.art == ART_OPENAI_ABO,
            aufwand: Some(aufwand.to_string()),
            ..OpenAiKonfig::default()
        };
        OpenAi::neu(geheimnis, konfig)
    }
    .map_err(|e| e.to_string())?
    .mit_verbindung(Some(v.id.clone()))
    .mit_vorab(vorab_ueber_api(
        vault,
        kanal,
        std::sync::Arc::clone(erste_kachel),
    ))
    .mit_lebenszeichen(phasen.puls(kanal))
    .mit_wiretap(crate::inspektor::http_wiretap());
    Ok(client)
}

/// Shared turn parameters for the single deduplicated `api_frage` dispatch across all HTTP
/// providers (Karte 3355).
struct ApiRunde<'a> {
    tutor: &'a TutorState,
    vault: &'a Vault,
    modell: &'a str,
    aufwand: &'a str,
    verlauf: &'a [Austausch],
    frage: &'a str,
    auftrag: &'a str,
    kontext: &'a FreiKontext,
    bilder: &'a [korrektur::Foto],
    bild_status: Option<&'a BrettBildStatus>,
    kanal: &'a Channel<TutorStueck>,
    abbruch: &'a mut tokio::sync::watch::Receiver<()>,
    phasen: &'a Phasen,
    live: Option<&'a crate::live::LiveState>,
    erste_kachel: &'a ErsteKachel,
    zweck: Zweck,
    kein_zeige_pdf: bool,
    leitplanken: &'a str,
    denker_modell: Option<&'a str>,
    denker_bau: Option<DenkerBau>,
}

impl<'a> ApiRunde<'a> {
    fn ausfuehren<'b, A: Anbieter + Sync + 'b>(
        self,
        anbieter: &'b A,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = Result<FreiErgebnis, String>> + Send + 'b>,
    >
    where
        'a: 'b,
    {
        Box::pin(api_frage(
            anbieter,
            self.tutor,
            self.vault,
            self.modell,
            self.aufwand,
            self.verlauf,
            self.frage,
            self.auftrag,
            self.kontext,
            self.bilder,
            self.bild_status,
            self.kanal,
            self.abbruch,
            self.phasen,
            self.live,
            self.erste_kachel,
            self.zweck,
            self.kein_zeige_pdf,
            self.leitplanken,
            self.denker_modell,
            self.denker_bau,
        ))
    }
}

/// KW6 / Karte 3526: background builds and internal preparation turns (`!ist_getippt`) neither
/// pull in old live-chat history nor belong to the live chat; free background questions
/// (`tutor_frei_vorbereiten`, `ist_getippt == true`) still read their snapshotted history (#2005).
fn verlauf_fuer_runde(
    tutor: &TutorState,
    kontext: &FreiKontext,
    zweck: Zweck,
    ist_getippt: bool,
) -> Vec<Austausch> {
    let ohne_verlauf = zweck == Zweck::Bauen || (zweck == Zweck::Vorbereiten && !ist_getippt);
    if ohne_verlauf {
        return Vec::new();
    }
    let limit = if kontext.mini_kontext() {
        MINI_MAX_VERLAUF
    } else {
        FREI_MAX_VERLAUF
    };
    fuer_modell_mit_limit(
        tutor
            .frei
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .verlauf(),
        limit,
    )
}

#[allow(clippy::too_many_arguments)]
async fn runde_frei(
    app: &tauri::AppHandle,
    tutor: &TutorState,
    vault: Vault,
    frage: String,
    ist_getippt: bool,
    zweck: Zweck,
    kontext: FreiKontext,
    bilder: Vec<korrektur::Foto>,
    bild_status: Option<&BrettBildStatus>,
    kanal: Channel<TutorStueck>,
    abbruch: &mut tokio::sync::watch::Receiver<()>,
    vorige_abgebrochen: bool,
    ersatz: Option<&str>,
    phasen: &Phasen,
    #[cfg(feature = "abo-motor")] bau_abo: Option<std::sync::Arc<crate::abo_motor::AboState>>,
) -> Result<FreiErgebnis, String> {
    let live_state = app.try_state::<crate::live::LiveState>();
    let auftrag = getippt(&frage, ist_getippt).to_string();
    let kein_zeige_pdf = sperre_zeige_pdf(&kontext, ist_getippt, &auftrag);
    let daten = crate::sicherung::daten_ordner(app)?;
    // One effort per purpose across every connection, the subscription too (0.7, K8; 0.8.22, VB1).
    // After a limit (AW1) the next connection takes over with the model of the purpose.
    let (v, modell, aufwand) = match ersatz {
        Some(id) => {
            let (v, m) = ersatz_aus(&daten, id, zweck)?;
            let aufwand = kontext
                .modell
                .as_ref()
                .filter(|w| {
                    zweck == Zweck::Vorbereiten
                        && lern_ki_http::AUFWAENDE.contains(&w.aufwand.as_str())
                })
                .map_or_else(|| aufwand_aus(&daten, zweck), |w| w.aufwand.clone());
            (v, m, aufwand)
        }
        None => lauf_aus(&daten, zweck, kontext.modell.as_ref())?,
    };
    // T6p: tell the window which connection and model actually run this attempt (also after fallback).
    let aufwand = aufwand_fuer_runde(
        &v,
        &kontext,
        zweck,
        &aufwand,
        &frage,
        kontext.explizite_bilder,
    );
    // Own servers get no effort, so neither the answer nor the log may name one.
    let aufwand = crate::tutor::gesendeter_aufwand(&v, &aufwand).to_string();
    let _ = kanal.send(TutorStueck {
        modell: Some(verbindungen::modell_name(&v, &modell)),
        ..TutorStueck::default()
    });
    // The chat of the log, whichever connection wrote it: a chat goes on after a change of it.
    let verlauf = verlauf_fuer_runde(tutor, &kontext, zweck, ist_getippt);
    #[cfg(feature = "abo-motor")]
    if v.art == ART_ABO {
        if let Some(l) = live_state.as_deref() {
            l.merke_anfrage("abo", vorige_abgebrochen);
        }
        let geholt = tutor
            .frei
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .geholt()
            .to_vec();
        let wahl = wahl_fuer_runde(&vault, &kontext, zweck, &geholt);
        let rk = runden_kontext_mit_skript(
            &vault,
            &kontext,
            &auftrag,
            Local::now().fixed_offset(),
            bild_status,
        );
        let abo = bau_abo.as_ref().unwrap_or(&tutor.abo);
        let grenze = fachgrenze(&vault, &kontext, &auftrag);
        // shortcut: the subscription CLI runs tools through `lern-mcp` without API keys or a
        // callback server, so `denker_fragen` is only advertised on API connections.
        let leitplanken = leitplanken_fuer(&v, &modell, false);
        let didaktik = didaktik_zustand(&vault, &kontext, &verlauf, Some(frage.as_str()), zweck);
        let (verlauf_verworfen, verlauf_verworfen_bytes) = {
            let f = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
            let alle = f.verlauf();
            let verworfen = alle.len().saturating_sub(verlauf.len());
            let bytes = alle[..verworfen]
                .iter()
                .map(|a| a.frage.len() + a.antwort.len())
                .sum();
            (verworfen, bytes)
        };
        let datei = datei_inhalt(&vault, &kontext, zweck);
        let vorlauf = baue_assembler_vorlauf(
            &vault,
            &kontext,
            zweck,
            rk.skript_hinweis
                .as_ref()
                .map(|(c, s)| (c.as_str(), s.as_str())),
            datei.as_ref().map(|(t, g)| (t.as_str(), *g)),
            verlauf_verworfen,
            verlauf_verworfen_bytes,
            didaktik.is_some(),
            Vec::new(),
            Vec::new(),
        );
        let datei_zug = datei.as_ref().map(|(t, _)| datei_austausch_aus(t));
        return Box::pin(crate::abo_motor::frage(
            app,
            tutor,
            abo,
            vault,
            &daten,
            &modell,
            &aufwand,
            &wahl,
            verlauf,
            datei_zug,
            frage,
            &auftrag,
            rk.text,
            &rk.system_skript_kontext,
            &leitplanken,
            didaktik.as_ref(),
            vorlauf,
            bilder,
            kanal,
            phasen,
            zweck,
            kein_zeige_pdf,
            kontext.begleit.as_deref(),
            kontext.datei.as_deref(),
            &grenze,
            abbruch,
        ))
        .await;
    }
    if let Some(l) = live_state.as_deref() {
        l.merke_anfrage("api", vorige_abgebrochen);
    }
    let erste_kachel = std::sync::Arc::new(ErsteKachel::default());
    let retry = ist_getippt || zweck != Zweck::Gespraech;
    let max_tokens = max_tokens_fuer(zweck);
    let geheimnis = if v.art == ART_OPENAI_ABO {
        Box::pin(bis_abbruch(abbruch, verbindungen::chatgpt_token(retry))).await?
    } else {
        Box::pin(bis_abbruch(abbruch, verbindungen::key(&v, retry)))
            .await?
            .ok_or(OHNE_KEY)?
    };
    let brauche_denker = kontext.pfad.is_none_or(|p| p.brauche_denker);
    let (denker_modell, denker_bau) = if brauche_denker {
        denker_vorbereiten(
            &v,
            &modell,
            zweck,
            &daten,
            Some(&geheimnis),
            #[cfg(feature = "abo-motor")]
            &tutor.abo,
        )
    } else {
        (None, None)
    };
    let leitplanken = leitplanken_fuer(&v, &modell, denker_modell.is_some());
    let aufruf = ApiRunde {
        tutor,
        vault: &vault,
        modell: &modell,
        aufwand: &aufwand,
        verlauf: &verlauf,
        frage: &frage,
        auftrag: &auftrag,
        kontext: &kontext,
        bilder: &bilder,
        bild_status,
        kanal: &kanal,
        abbruch,
        phasen,
        live: live_state.as_deref(),
        erste_kachel: &erste_kachel,
        zweck,
        kein_zeige_pdf,
        leitplanken: &leitplanken,
        denker_modell: denker_modell.as_deref(),
        denker_bau,
    };
    match v.art.as_str() {
        ART_OPENAI_ABO | ART_OPENAI_API | ART_OPENROUTER | ART_EIGENER_SERVER => {
            let client = baue_openai_client(
                &v,
                &geheimnis,
                &modell,
                &aufwand,
                max_tokens,
                &vault,
                &kanal,
                &erste_kachel,
                phasen,
            )?;
            drop(geheimnis);
            aufruf.ausfuehren(&client).await
        }
        ART_GOOGLE_API => {
            let konfig = GeminiKonfig {
                modell: modell.clone(),
                max_tokens,
                aufwand: Some(aufwand.clone()),
                ..GeminiKonfig::default()
            };
            let client = Gemini::neu(&geheimnis, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()))
                .mit_lebenszeichen(phasen.puls(&kanal))
                .mit_wiretap(crate::inspektor::http_wiretap());
            drop(geheimnis);
            aufruf.ausfuehren(&client).await
        }
        _ => {
            let konfig = Konfig {
                modell: modell.clone(),
                max_tokens,
                aufwand: aufwand.clone(),
                ..Konfig::default()
            };
            let client = Client::neu(&geheimnis, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()))
                .mit_vorab(vorab_ueber_api(
                    &vault,
                    &kanal,
                    std::sync::Arc::clone(&erste_kachel),
                ))
                .mit_lebenszeichen(phasen.puls(&kanal))
                .mit_wiretap(crate::inspektor::http_wiretap());
            drop(geheimnis);
            aufruf.ausfuehren(&client).await
        }
    }
}

/// PA3: a turn of the conversation takes the skills of where he is (`skills::fuer_brett`),
/// preparing takes `skills::fuer_vorbereiten`, and background tile builds take `skills::fuer_bauen`.
fn skill_namen(vault: &Vault, k: &FreiKontext, zweck: Zweck) -> Vec<&'static str> {
    match zweck {
        Zweck::Vorbereiten => skills::fuer_vorbereiten(k.blatt.is_some()),
        Zweck::Bauen => skills::fuer_bauen(),
        Zweck::Gespraech => skills::fuer_brett(
            vault,
            &k.ansicht,
            k.brett.as_ref().map(|b| b.id.as_str()),
            k.blatt.is_some(),
        ),
    }
}

/// Active skills for one turn: on a validated prepared-lesson side question (`erklaer_ort`),
/// provides only the slim `erklaer_befehl` tool without `erklaerung` authoring bloat
/// (`erklaer_bauen`/`drehbuch_schreiben`) unless `erklaerung` was explicitly fetched (Karte 3323).
fn wahl_fuer_runde(
    vault: &Vault,
    k: &FreiKontext,
    zweck: Zweck,
    geholt: &[String],
) -> Vec<skills::Skill> {
    let mut namen = skills::mit_geholten(&skill_namen(vault, k, zweck), geholt);
    if zweck == Zweck::Gespraech
        && k.erklaer_ort.is_some()
        && !geholt.iter().any(|g| g == "erklaerung")
    {
        namen.retain(|n| *n != "erklaerung");
    }
    let wahl = skills::waehle(&namen);
    if zweck == Zweck::Gespraech && k.erklaer_ort.is_some() {
        skills::mit_erklaer_befehl(wahl)
    } else {
        wahl
    }
}

/// The active subject of a turn, whose PDFs alone are opened unless his words name another (#2712).
fn fachgrenze(vault: &Vault, k: &FreiKontext, auftrag: &str) -> Fachgrenze {
    match &k.grenze {
        // Preparing has weighed his own words already; an order of the core must not open more.
        Some(g) => (**g).clone(),
        None => aktive_grenze(vault, k, Local::now().fixed_offset()).mit_frage(vault, auftrag),
    }
}

/// Builds the tool box for a turn: preparation and background builds run without the stage (T6a);
/// an active whiteboard without an explicit PDF request blocks `zeige_pdf` and QP1 auto-open (#2453).
/// Reuses the shared WAL search index warm-path when `index_extern_aktuell` is true while keeping
/// `.mit_auftrag(auftrag)` active so `ErklaerArt` and `Genauigkeit` stay enforced (Karte 3357).
fn tutor_kasten_fuer_runde(
    vault: Vault,
    wahl: &[skills::Skill],
    jetzt: DateTime<FixedOffset>,
    auftrag: &str,
    zweck: Zweck,
    kein_zeige_pdf: bool,
    phasen: &Phasen,
) -> Result<TutorKasten, String> {
    let werkzeuge = lern_mcp::Werkzeuge::new(vault)
        .mit_index_extern_aktuell(phasen.index_extern_aktuell)
        .mit_app_daten(phasen.app_daten.clone());
    let k = TutorKasten::mit_werkzeugen(werkzeuge, wahl, jetzt)?.mit_auftrag(auftrag);
    Ok(if zweck != Zweck::Gespraech {
        k.ohne_buehne()
    } else if kein_zeige_pdf {
        k.ohne_pdf_buehne()
    } else {
        k
    })
}

#[cfg(test)]
fn tutor_kasten_mit_index(
    vault: Vault,
    wahl: &[skills::Skill],
    jetzt: DateTime<FixedOffset>,
    auftrag: &str,
    zweck: Zweck,
    kein_zeige_pdf: bool,
    index_extern_aktuell: bool,
) -> Result<TutorKasten, String> {
    let phasen = Phasen::neu(Instant::now(), 0).mit_index_extern_aktuell(index_extern_aktuell);
    tutor_kasten_fuer_runde(vault, wahl, jetzt, auftrag, zweck, kein_zeige_pdf, &phasen)
}

#[cfg(test)]
fn tutor_kasten(
    vault: Vault,
    wahl: &[skills::Skill],
    jetzt: DateTime<FixedOffset>,
    auftrag: &str,
    zweck: Zweck,
    kein_zeige_pdf: bool,
) -> Result<TutorKasten, String> {
    tutor_kasten_mit_index(vault, wahl, jetzt, auftrag, zweck, kein_zeige_pdf, false)
}

/// Search-round budget for the API loop (Karte 3357): capped to 1 when pre-retrieval already
/// delivered hits on a conversation turn; uncapped for preparation and background builds.
pub(crate) fn max_such_runden_fuer(zweck: Zweck, mit_pre_retrieval: bool) -> Option<usize> {
    (zweck == Zweck::Gespraech && mit_pre_retrieval).then_some(1)
}

/// Runs one free-tutor turn on any API provider, updates the in-memory chat log and collects
/// pending writes.
#[allow(clippy::too_many_arguments)]
async fn api_frage<A, D, F>(
    anbieter: &A,
    tutor: &TutorState,
    vault: &Vault,
    modell: &str,
    aufwand: &str,
    verlauf: &[Austausch],
    frage: &str,
    auftrag: &str,
    kontext: &FreiKontext,
    bilder: &[korrektur::Foto],
    bild_status: Option<&BrettBildStatus>,
    kanal: &Channel<TutorStueck>,
    abbruch: &mut tokio::sync::watch::Receiver<()>,
    phasen: &Phasen,
    live: Option<&crate::live::LiveState>,
    erste_kachel: &ErsteKachel,
    zweck: Zweck,
    kein_zeige_pdf: bool,
    leitplanken: &str,
    denker_modell: Option<&str>,
    denker_bau: Option<F>,
) -> Result<FreiErgebnis, String>
where
    A: Anbieter + Sync,
    D: Anbieter + Send + Sync,
    F: FnOnce(&str) -> Result<D, lern_ki_http::HttpFehler> + Send,
{
    let beginn = phasen.beginn;
    let ohne_chat = matches!(zweck, Zweck::Bauen | Zweck::Vorbereiten);
    // PA6: what the chat fetched before stays for the rest of it.
    let geholt = tutor
        .frei
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .geholt()
        .to_vec();
    let wahl = wahl_fuer_runde(vault, kontext, zweck, &geholt);
    let jetzt = Local::now().fixed_offset();
    let didaktik = didaktik_zustand(vault, kontext, verlauf, Some(frage), zweck);
    let formel_gate = didaktik
        .as_ref()
        .filter(|d| !d.ist_zwischenfrage_seitenast())
        .map(|d| d.formel_gate);
    let mut kasten = MeldenderKasten {
        innen: tutor_kasten_fuer_runde(
            vault.clone(),
            &wahl,
            jetzt,
            auftrag,
            zweck,
            kein_zeige_pdf,
            phasen,
        )?
        .mit_begleit(kontext.begleit.as_deref().cloned())
        .mit_offener_datei(kontext.datei.clone())
        .mit_offenem_brett(kontext.brett.as_ref().map(|b| b.id.clone()))
        .mit_grenze(fachgrenze(vault, kontext, auftrag))
        .mit_formel_gate(formel_gate),
        kanal,
        kachel_nr: 0,
        live,
        erste_kachel,
        aktivitaet: &tutor.aktivitaet,
    };
    let start_stand = tutor.frei_stand.load(Ordering::SeqCst);
    // Builds and preparations write no exchange: `KEIN_CHAT` makes `merke` skip them (KW6, Karte 3526).
    let stand = if ohne_chat { KEIN_CHAT } else { start_stand };
    let mut erstes_wort = None;
    let mut erster_chunk_geloggt = false;
    let mut senden = |t: &str| {
        tutor.melde_aktivitaet();
        if !t.trim().is_empty() {
            if zweck == Zweck::Vorbereiten && !erster_chunk_geloggt {
                erster_chunk_geloggt = true;
                crate::tutor_uebung::uebung_schritt_log(
                    vault,
                    "erster_chunk",
                    &format!("quelle=api bytes={}", t.len()),
                );
            }
            if let Some(l) = live.filter(|_| erstes_wort.is_none()) {
                l.merke_erstes_token();
            }
            erstes_wort.get_or_insert_with(Instant::now);
        }
        // A closed window only loses the live view; the turn itself finishes.
        let _ = kanal.send(TutorStueck {
            text: t.to_string(),
            ..TutorStueck::default()
        });
    };
    let plan_pflicht = zweck == Zweck::Vorbereiten && auftrag.is_empty();
    // In the lesson the bar responds; the free tutor only gets the recent lesson line.
    let mut rk = runden_kontext_mit_skript(vault, kontext, auftrag, jetzt, bild_status);
    let datei = datei_inhalt(vault, kontext, zweck);
    if let Some((datei_text, _)) = &datei {
        rk.text.push_str(datei_text);
    }
    haenge_pre_retrieval_an(&mut rk.text, phasen.pre_retrieval());
    if let Some(l) = live {
        l.merke_kontext();
    }
    // The rounds count from here; the line counts from `beginn` (TW1).
    let vorlauf = u32::try_from(beginn.elapsed().as_millis()).unwrap_or(u32::MAX);
    // VR1821: structured preparation turns (`ist_getippt == false` -> empty `auftrag`) must emit
    // a numbered plan as text; free background questions (`tutor_frei_vorbereiten`) keep `frei_zug`.
    let (sitzung, verlauf_verworfen, verlauf_verworfen_bytes) = {
        let f = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
        let alle = f.verlauf();
        let verworfen = alle.len().saturating_sub(verlauf.len());
        let bytes = alle[..verworfen]
            .iter()
            .map(|a| a.frage.len() + a.antwort.len())
            .sum();
        (f.id(), verworfen, bytes)
    };
    let mut denker = denker_modell
        .zip(denker_bau)
        .map(|(dm, bau)| DenkerBruecke {
            vault,
            sitzung,
            prompt_version: skills::version_von(&wahl),
            denker_modell: dm.to_string(),
            wache: lern_agent::DenkerWache::default(),
            anbieter_bau: Some(bau),
            warnungen: Vec::new(),
            live,
            _marker: std::marker::PhantomData,
        });
    let (mut system_zusatz, asm_kand, asm_verdicts) =
        assembler_system_zusatz_mit_bericht(vault, sitzung, leitplanken, None, &[]);
    let in_pruefung = lern_core::web_suche::ist_pruefung_gesperrt(vault, &kontext.ansicht);
    let web_modus = lern_core::web_suche::effektiver_modus(
        vault,
        kontext.internet_fallback,
        zweck == Zweck::Vorbereiten,
        &kontext.ansicht,
    );
    let web_prompt = lern_core::web_suche::prompt_abschnitt(web_modus, in_pruefung);
    if !web_prompt.is_empty() {
        system_zusatz.push_str(&web_prompt);
    }
    let web_kanal = kanal.clone();
    let mut web_suche = (!in_pruefung && !web_modus.ist_aus()).then(|| {
        WebSucheWerkzeug::neu(vault, web_modus, kontext.ansicht.clone()).mit_quellen_callback(
            move |quellen| {
                let _ = web_kanal.send(TutorStueck {
                    web_quellen: quellen.to_vec(),
                    ..TutorStueck::default()
                });
            },
        )
    });
    let assembler_vorlauf = baue_assembler_vorlauf(
        vault,
        kontext,
        zweck,
        rk.skript_hinweis
            .as_ref()
            .map(|(c, s)| (c.as_str(), s.as_str())),
        datei.as_ref().map(|(t, g)| (t.as_str(), *g)),
        verlauf_verworfen,
        verlauf_verworfen_bytes,
        didaktik.is_some(),
        asm_kand,
        asm_verdicts,
    );
    let max_such_runden = max_such_runden_fuer(zweck, phasen.pre_retrieval().is_some());
    let lauf_id = lern_ki_http::naechste_lauf_id();
    let mut a = bis_abbruch(
        abbruch,
        lern_ki_http::mit_lauf_id(lauf_id, async {
            let optionen = FreiOptionen {
                aufwand: Some(aufwand),
                system_skript_kontext: &rk.system_skript_kontext,
                system_zusatz: &system_zusatz,
                zusatz_werkzeug: denker
                    .as_mut()
                    .map(|d| d as &mut (dyn ZusatzWerkzeug + Send)),
                web_suche: web_suche
                    .as_mut()
                    .map(|w| w as &mut (dyn ZusatzWerkzeug + Send)),
                didaktik: didaktik.as_ref(),
                assembler_vorlauf: Some(&assembler_vorlauf),
                max_such_runden,
            };
            let r = if plan_pflicht {
                Box::pin(vorbereiten_zug_mit_optionen(
                    anbieter,
                    vault,
                    &mut kasten,
                    &wahl,
                    &rk.text,
                    verlauf,
                    frage,
                    bilder,
                    optionen,
                    &mut senden,
                ))
                .await
            } else {
                Box::pin(frei_zug_mit_optionen(
                    anbieter,
                    vault,
                    &mut kasten,
                    &wahl,
                    &rk.text,
                    verlauf,
                    frage,
                    bilder,
                    optionen,
                    &mut senden,
                ))
                .await
            };
            r.map_err(|e| e.to_string())
        }),
    )
    .await?;
    if let Some(bericht) = a.assembler_bericht.take() {
        let sitzung_key = sitzung.map(|id| id.to_string()).unwrap_or_default();
        let kontext_schluessel = format!("{sitzung_key}:{}:{zweck:?}", kontext.ansicht);
        crate::inspektor::aufzeichnen_assembler(
            a.modell.as_deref().unwrap_or(modell),
            None,
            Some(kontext_schluessel),
            a.runden.len().max(1),
            Some(lauf_id),
            bericht,
        );
    }
    if let Some(d) = denker {
        a.warnungen.extend(d.warnungen);
    }
    if !ohne_chat && stand != KEIN_CHAT && tutor.frei_stand.load(Ordering::SeqCst) == stand {
        tutor
            .frei
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .merke_geholt(kasten.innen.geholt());
    }
    let mut messung = gemessen(beginn, erstes_wort, a.werkzeug_runden);
    messung.kontext_ms = Some(vorlauf);
    messung.erste_kachel_ms = erste_kachel
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .map(|t| u32::try_from((t - beginn).as_millis()).unwrap_or(u32::MAX));
    // MA2: the model the connection reported goes into the log with the answer.
    messung.gemeldet = Some(a.modell.clone().unwrap_or_default());
    messung.runden = std::mem::take(&mut a.runden)
        .into_iter()
        .map(|mut r| {
            r.start_ms = r.start_ms.saturating_add(vorlauf);
            r.ende_ms = r.ende_ms.saturating_add(vorlauf);
            r
        })
        .collect();
    messung.cache_treffer =
        lern_core::gefuehrt::summe_opt(messung.runden.iter().map(|r| r.cache_treffer));
    messung.thinking_tokens =
        lern_core::gefuehrt::summe_opt(messung.runden.iter().map(|r| r.thinking_tokens));
    if let Some(l) = live {
        l.merke_verbrauch(messung.cache_treffer, messung.thinking_tokens);
    }
    let tokens_ein: u64 = messung.runden.iter().map(|r| r.kontext_tokens).sum();
    let tokens_aus: u64 = messung.runden.iter().map(|r| r.aus_tokens).sum();
    if tokens_ein > 0 || tokens_aus > 0 {
        let _ = kanal.send(TutorStueck {
            verbrauch: Some(crate::tutor::LiveVerbrauch {
                tokens_ein,
                tokens_aus,
                cache_treffer: messung.cache_treffer,
            }),
            ..TutorStueck::default()
        });
    }
    phasen.logge(vault, modell, aufwand, &messung);
    let check_erlaubt = kontext::frei_vorwissen_check_erlaubt(kontext, frage);
    a.text = lern_core::vorwissen_check::bereinige(&a.text, check_erlaubt);
    // Paid for and on the screen: a full disk must not take the answer away again.
    let unterdrueckter_weiter_block = !a.abgelehnt
        && a.text.trim().is_empty()
        && a.werkzeug_runden == 0
        && lern_core::dialog::ist_weiter_block_auftrag(frage);
    if !unterdrueckter_weiter_block {
        if let Err(e) = merke_mit_aufruf(
            tutor, vault, stand, jetzt, frage, &a.text, modell, aufwand, &messung,
        ) {
            a.warnungen
                .insert(0, format!("Der Chat ließ sich nicht sichern: {e}"));
        }
    }
    let vorhaben = merke_vorhaben(tutor, start_stand, kasten.innen.vorhaben().to_vec());
    Ok(FreiErgebnis {
        text: a.text,
        abgelehnt: a.abgelehnt,
        kosten_usd: a.kosten_usd,
        warnungen: a.warnungen,
        karten: kasten.innen.karten().to_vec(),
        vorhaben,
        meldung: melde(modell, aufwand, a.modell.as_deref()),
        stop_grund: a.stop_grund,
    })
}

pub(crate) fn merke_vorhaben(
    tutor: &TutorState,
    stand: u64,
    vorhaben: Vec<Vorhaben>,
) -> Vec<Vorhaben> {
    let mut wartend = tutor.wartend.lock().unwrap_or_else(|e| e.into_inner());
    if tutor.frei_stand.load(Ordering::SeqCst) != stand {
        return Vec::new();
    }
    wartend.extend(vorhaben.iter().map(|v| (v.id.clone(), v.clone())));
    vorhaben
}

/// "Abbrechen": ends the question in flight (or the named/running free background
/// preparation), on the subscription its process. Takes no slot, the running question holds it.
#[tauri::command]
pub async fn tutor_frei_abbrechen(
    app: tauri::AppHandle,
    vorbereitung: Option<String>,
) -> Result<(), String> {
    if vorbereitung.is_none() {
        let vordergrund_laeuft = {
            let tutor = app.state::<TutorState>();
            let laeuft = tutor.frei_runde.try_lock().is_err();
            // Wake async `bis_abbruch` waits immediately without waiting for a blocking thread.
            tutor.frei_abbruch.send_replace(());
            laeuft
        };
        return tauri::async_runtime::spawn_blocking(move || {
            #[cfg(feature = "abo-motor")]
            app.state::<TutorState>().abo.abbrechen();
            if !vordergrund_laeuft {
                crate::tutor_lektion::frei_vorbereitungen_abbrechen(None);
            }
        })
        .await
        .map_err(|e| e.to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        frei_abbrechen_mit_vorbereitung(&app.state::<TutorState>(), vorbereitung.as_deref());
    })
    .await
    .map_err(|e| e.to_string())
}

pub(crate) fn frei_abbrechen_mit_vorbereitung(tutor: &TutorState, vorbereitung: Option<&str>) {
    if let Some(id) = vorbereitung {
        crate::tutor_lektion::frei_vorbereitungen_abbrechen(Some(id));
        return;
    }
    let vordergrund_laeuft = tutor.frei_runde.try_lock().is_err();
    tutor.frei_abbrechen();
    if !vordergrund_laeuft {
        crate::tutor_lektion::frei_vorbereitungen_abbrechen(None);
    }
}

/// Leaves the running chat with nothing unsaved. If that fails it stays open: a new chat must not
/// cost what the log does not have yet.
pub(crate) fn verlasse(tutor: &TutorState, vault: &Vault) -> Result<(), String> {
    tutor
        .frei
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .sichere(vault, LEHR_MODELL, LEHR_AUFWAND)
        .map_err(|e| e.to_string())?;
    tutor.vergiss_frei();
    Ok(())
}

pub(crate) fn frei_leeren_mit(tutor: &TutorState, vault: Option<&Vault>) -> Result<(), String> {
    match vault {
        Some(vault) => verlasse(tutor, vault)?,
        // Without a vault there is nothing to keep.
        None => tutor.vergiss_frei(),
    }
    tutor.frei_abbrechen();
    Ok(())
}

/// "Neuer Chat": the old one is in the log, memory starts empty, and any running turn is aborted.
#[tauri::command]
pub async fn tutor_frei_leeren(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let vault = aktueller_vault(&state).ok();
    crate::tutor::blockierend(move || frei_leeren_mit(&app.state::<TutorState>(), vault.as_ref()))
        .await
}

fn chat_id(id: &str) -> Result<Id, String> {
    id.parse()
        .map_err(|_| "Diesen Chat gibt es nicht.".to_string())
}

/// Goes on with an earlier chat. Only reads and costs nothing. Cards and proposals of the chat left
/// behind go with it: they were never in the log.
#[tauri::command]
pub async fn tutor_frei_oeffnen(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let chat = FreiChat::oeffne(&vault, chat_id(&id)?).map_err(|e| e.to_string())?;
    verlasse(&tutor, &vault)?;
    *tutor.frei.lock().unwrap_or_else(|e| e.into_inner()) = chat;
    Ok(())
}

pub(crate) fn whiteboard_anlegen_mit(
    vault: &Vault,
    tutor: &TutorState,
    cortex: &str,
) -> Result<bretter::BrettKopf, String> {
    let kopf = bretter::whiteboards::anlegen(vault, cortex, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    verlasse(tutor, vault)?;
    tutor.frei_abbrechen();
    *tutor.frei.lock().unwrap_or_else(|e| e.into_inner()) = FreiChat::leer_zum_brett(&kopf.id);
    Ok(kopf)
}

/// „Neu“ (0.6, K1): a new whiteboard in `cortex` and a new chat that belongs to it.
/// Creating an empty whiteboard is independent of a running tutor answer (#2394).
#[tauri::command]
pub async fn whiteboard_anlegen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    cortex: String,
) -> Result<bretter::BrettKopf, String> {
    let vault = aktueller_vault(&state)?;
    crate::tutor::blockierend(move || {
        lern_core::absturz::setze_breadcrumb(&vault, "whiteboard");
        whiteboard_anlegen_mit(&vault, &app.state::<TutorState>(), &cortex)
    })
    .await
}

/// A whiteboard opened again (0.6, K1): its state, and its chat goes on where it was.
#[tauri::command]
pub async fn whiteboard_oeffnen(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
) -> Result<bretter::BrettStand, String> {
    let vault = aktueller_vault(&state)?;
    lern_core::absturz::setze_breadcrumb(&vault, "whiteboard");
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let chat = FreiChat::zum_brett(&vault, &id).map_err(|e| e.to_string())?;
    let stand = bretter::whiteboards::oeffnen(&vault, &id, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    verlasse(&tutor, &vault)?;
    *tutor.frei.lock().unwrap_or_else(|e| e.into_inner()) = chat;
    Ok(stand)
}

/// „Löschen“ (0.8.11, B5): the whiteboard goes to the bin (`whiteboards::loeschen`). Was its chat
/// the open one, that ends with it, so the tutor does not go on writing to a board that is gone.
#[tauri::command]
pub async fn whiteboard_loeschen(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    loesche_brett(&tutor, &vault, &id)
}

fn loesche_brett(tutor: &TutorState, vault: &Vault, id: &str) -> Result<(), String> {
    let sein = FreiChat::zum_brett(vault, id)
        .map_err(|e| e.to_string())?
        .id();
    bretter::whiteboards::loeschen(vault, id).map_err(|e| e.to_string())?;
    // Two chats without an ID yet are not the same chat (a fresh „Neu“ and a board never talked on).
    let offen = {
        let f = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
        f.brett() == Some(id) || (sein.is_some() && f.id() == sein)
    };
    if offen {
        verlasse(tutor, vault)?;
    }
    Ok(())
}

/// Takes a chat out of the list; see `gefuehrt::chat_loeschen`.
#[tauri::command]
pub async fn tutor_frei_loeschen(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let id = chat_id(&id)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    gefuehrt::chat_loeschen(&vault, id).map_err(|e| e.to_string())?;
    // Going on with it would bring it back.
    let offen = tutor.frei.lock().unwrap_or_else(|e| e.into_inner()).id() == Some(id);
    if offen {
        tutor.vergiss_frei();
    }
    Ok(())
}

/// The click on a proposal. Only an ID comes from the window, the text stayed here.
#[tauri::command]
pub async fn tutor_vorhaben_ausfuehren(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let v = tutor
        .wartend
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
        .ok_or("Dieser Vorschlag ist nicht mehr da.")?;
    v.ausfuehren(&vault).map(|_| ())
}

#[tauri::command]
pub async fn tutor_vorhaben_verwerfen(
    tutor: State<'_, TutorState>,
    id: String,
) -> Result<(), String> {
    tutor
        .wartend
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
    Ok(())
}

/// A sheet as the app read it. `fotos` are base64, pictures of the pages or a photo; they stay in
/// memory and go nowhere but into this one call.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct BlattDatei {
    pub name: Option<String>,
    pub text: Option<String>,
    pub fotos: Vec<String>,
}

pub fn blatt_quelle(d: BlattDatei) -> Result<BlattQuelle, String> {
    let fotos = d
        .fotos
        .iter()
        .take(MAX_BLATT_FOTOS)
        .map(|f| korrektur::foto_pruefen(f).map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(BlattQuelle {
        name: d.name,
        text: d.text,
        fotos,
    })
}

/// What the preview needs. `schluessel` names the plan, which stays on this side with its topics.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BlattGelesenAntwort {
    pub schluessel: String,
    pub vorschau: BlattVorschau,
    pub kosten_usd: f64,
    pub warnungen: Vec<String>,
}

async fn blatt_lesen_mit<A, F, Fut>(
    state: &AppState,
    tutor: &TutorState,
    datei: BlattDatei,
    motor_laden: F,
) -> Result<BlattGelesenAntwort, String>
where
    A: Anbieter,
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<A, String>>,
{
    let vault = aktueller_vault(state)?;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    let quelle = blatt_quelle(datei)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let motor = motor_laden().await?;
    // Re-check after async motor/token load in case a written exam started while waiting.
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    let heute = Local::now().date_naive();
    let g = blatt_lesen(&motor, &vault, &quelle, heute)
        .await
        .map_err(|e| e.to_string())?;
    let schluessel = Id::new().to_string();
    let vorschau = g.plan.vorschau.clone();
    tutor
        .blaetter
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(schluessel.clone(), g.plan);
    Ok(BlattGelesenAntwort {
        schluessel,
        vorschau,
        kosten_usd: g.kosten_usd,
        warnungen: g.warnungen,
    })
}

/// One paid call: the learner handed in the file, that is the click.
#[tauri::command]
pub async fn tutor_blatt_lesen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    datei: BlattDatei,
) -> Result<BlattGelesenAntwort, String> {
    blatt_lesen_mit(&state, &tutor, datei, || async {
        let v = verbindungen::standard_verbindung(&app, Tutor::Vorbereiten)?;
        verbindungen::motor_fuer(
            &app,
            &tutor,
            &v,
            v.modelle.normal.clone(),
            "low",
            BLATT_MAX_TOKENS,
            true,
        )
        .await
    })
    .await
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BlattEingetragen {
    pub blatt: String,
    pub fach: String,
}

/// The one click of the preview.
#[tauri::command]
pub async fn tutor_blatt_eintragen(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    schluessel: String,
    wahl: BlattWahl,
) -> Result<BlattEingetragen, String> {
    let vault = aktueller_vault(&state)?;
    let plan = tutor
        .blaetter
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&schluessel)
        .cloned()
        .ok_or("Diese Vorschau ist nicht mehr da.")?;
    let eingabe = plan.eingabe(&wahl)?;
    let blatt = blatt_eintragen(&vault, &eingabe)?;
    tutor
        .blaetter
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&schluessel);
    Ok(BlattEingetragen {
        blatt,
        fach: wahl.fach,
    })
}

/// Limit the Decision-Router to free-mode turns with an active whiteboard/board context;
/// other views, short replies, `WEITER_BLOCK`, fastpath (`!pfad.brauche_router`), preparation,
/// and builds never use tile templates.
fn router_noetig(k: &FreiKontext, zweck: Zweck, frage: &str) -> bool {
    zweck == Zweck::Gespraech
        && !k.schnell
        && k.pfad.is_none_or(|p| p.brauche_router)
        && k.vorlage_empfehlung.is_none()
        && !lern_core::dialog::ist_weiter_block_auftrag(frage)
        && frage.trim().len() >= 8
        && (k.ansicht == TUTOR || k.brett.is_some() || k.tafel_offen == Some(true))
}

/// Attaches the active free-mode steering signal only to typed free conversations.
fn didaktik_signal_laden(
    vault: &Vault,
    zweck: Zweck,
    getippt: bool,
    kontext: &mut FreiKontext,
) -> Option<lern_core::didaktik_feedback::SteuersignalQuelle> {
    if zweck != Zweck::Gespraech || !getippt || kontext.schnell || kontext.didaktik_signal.is_some()
    {
        return None;
    }
    let sig = lern_core::didaktik_feedback::aktives_steuersignal(vault)
        .ok()
        .flatten()?;
    kontext.didaktik_signal = Some(sig.text.clone());
    Some(sig)
}
