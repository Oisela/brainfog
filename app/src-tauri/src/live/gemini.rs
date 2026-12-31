use std::collections::{HashSet, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::{DateTime, FixedOffset, Local};
use lern_core::bretter::begleit::Begleit;
use lern_core::ki::{ausweichen, Gespraechsweg, KEIN_WEG};
use lern_core::skills;
use lern_core::verbindungen::ART_GOOGLE_API;
use lern_ki_http::{
    GeminiLive, GeminiLiveKonfig, HttpFehler, Live, LiveEmpfaenger, LiveSender, TutorFehler,
    GEMINI_LIVE_MODELL, LIVE_AUS_RATE,
};
use lern_mcp::tutor::TutorKasten;
use lern_sprache::audio;
use lern_sprache::live::{hat_eigenes_wort, EchoTor, Meldung, Regeln};
use tauri::ipc::Channel;
use tauri::Manager;

use super::{
    beginne, halte_wach, oeffne_wach, sperre, starte_lokal, Ausgabe, LiveState, MIKROFON_WEG,
    STUMM_NACH,
};
use crate::lautsprecher::PcmUmrechner;
use crate::sprache::{Aufnahme, SpracheState};
use crate::tutor::TutorState;
use crate::tutor_frei::{
    aktive_grenze, begleit_lage, didaktik_zustand, frage_kontext, fuer_modell, merke,
    merke_vorhaben, sperre_zeige_pdf, FreiKontext, Zweck,
};
use crate::AppState;
use lern_core::gefuehrt::{LiveZug, Messung};

#[derive(Clone, serde::Serialize)]
pub(crate) struct LiveTurn {
    karten: Vec<lern_core::steuerung::KlickKarte>,
    vorhaben: Vec<lern_mcp::tutor::Vorhaben>,
}

/// How long after its last queued sample the tutor's voice still counts as speaking: the room and
/// the device buffer give the echo back a little later.
const ECHO_NACHLAUF: Duration = Duration::from_millis(500);

/// Tool calls may run blocking Vault/SQLite I/O or wait up to 20 s (`erklaer_bauen`).
const WERKZEUG_TIMEOUT: Duration = Duration::from_secs(30);

type LiveFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Sending half of a Gemini Live session, abstracted so the app loop runs against a fake stream.
trait GeminiSchreiber: Send {
    fn sende_ton<'a>(&'a mut self, pcm: &'a [f32]) -> LiveFuture<'a, Result<(), HttpFehler>>;
    fn sende_bild<'a>(&'a mut self, _jpeg: &'a [u8]) -> LiveFuture<'a, Result<(), HttpFehler>> {
        Box::pin(async { Ok(()) })
    }
    fn verwerfe(&mut self, _ids: &[String]) {}
    fn antworte<'a>(
        &'a mut self,
        kasten: TutorKasten,
        aufrufe: &'a [lern_core::dialog::WerkzeugAufruf],
    ) -> LiveFuture<'a, Result<TutorKasten, HttpFehler>>;
}

/// Receiving half of a Gemini Live session.
trait GeminiLeser: Send {
    fn naechstes(&mut self) -> LiveFuture<'_, Result<Option<Live>, TutorFehler>>;
}

impl GeminiSchreiber for LiveSender {
    fn sende_ton<'a>(&'a mut self, pcm: &'a [f32]) -> LiveFuture<'a, Result<(), HttpFehler>> {
        Box::pin(LiveSender::sende_ton(self, pcm))
    }

    fn sende_bild<'a>(&'a mut self, jpeg: &'a [u8]) -> LiveFuture<'a, Result<(), HttpFehler>> {
        Box::pin(LiveSender::sende_bild(self, jpeg))
    }

    fn verwerfe(&mut self, ids: &[String]) {
        LiveSender::verwerfe(self, ids);
    }

    fn antworte<'a>(
        &'a mut self,
        kasten: TutorKasten,
        aufrufe: &'a [lern_core::dialog::WerkzeugAufruf],
    ) -> LiveFuture<'a, Result<TutorKasten, HttpFehler>> {
        Box::pin(LiveSender::antworte_blockierend(self, kasten, aufrufe))
    }
}

impl GeminiLeser for LiveEmpfaenger {
    fn naechstes(&mut self) -> LiveFuture<'_, Result<Option<Live>, TutorFehler>> {
        Box::pin(LiveEmpfaenger::naechstes(self))
    }
}

/// Why a Gemini Live conversation ended with an error.
#[derive(Debug, PartialEq, Eq)]
enum GeminiEnde {
    /// Gemini unavailable, missing key, limit reached, or stream failure -> fall back via `ausweichen`.
    Ausweichen,
    /// Local microphone error -> report directly without switching to local mic recognition.
    Geraet(String),
}

/// Silences the shared speaker stream whenever the Gemini Live task exits or is cancelled.
struct Stiller(Arc<dyn Ausgabe>);

impl Drop for Stiller {
    fn drop(&mut self) {
        self.0.still();
    }
}

fn ausweichen_nach_gemini(lokal_da: bool) -> Option<Gespraechsweg> {
    ausweichen(Gespraechsweg::GeminiLive, false, false, lokal_da)
}

async fn gemini_key(app: &tauri::AppHandle) -> Result<String, GeminiEnde> {
    let ordner = crate::sicherung::daten_ordner(app).map_err(|_| GeminiEnde::Ausweichen)?;
    let alle = crate::verbindungen::lade_aus(&ordner).map_err(|_| GeminiEnde::Ausweichen)?;
    for v in alle.verbindungen.iter().filter(|v| v.art == ART_GOOGLE_API) {
        if let Ok(Some(k)) = crate::verbindungen::key(v, false).await {
            if !k.trim().is_empty() {
                return Ok(k);
            }
        }
    }
    Err(GeminiEnde::Ausweichen)
}

/// Milliseconds since `beginn`, as the log fields count them.
fn ms_seit(beginn: Instant) -> u32 {
    u32::try_from(beginn.elapsed().as_millis()).unwrap_or(u32::MAX)
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
async fn gemini_loop<S, R, F, M, T, K>(
    mic: Box<dyn Aufnahme>,
    output: Arc<dyn Ausgabe>,
    sender: &mut S,
    receiver: &mut R,
    tools: TutorKasten,
    neue_werkzeuge: F,
    ende: &AtomicBool,
    regeln: &Regeln,
    stand_ok: K,
    melde: M,
    runde_fertig: T,
) -> Result<(), GeminiEnde>
where
    S: GeminiSchreiber,
    R: GeminiLeser,
    F: FnMut(DateTime<FixedOffset>) -> Result<TutorKasten, String>,
    K: Fn() -> bool,
    M: FnMut(Meldung),
    T: FnMut(&str, &str, DateTime<FixedOffset>, &TutorKasten, Messung) -> Result<(), String>,
{
    gemini_loop_mit_bild(
        mic,
        output,
        sender,
        receiver,
        tools,
        neue_werkzeuge,
        ende,
        regeln,
        stand_ok,
        melde,
        runde_fertig,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn gemini_loop_mit_bild<S, R, F, M, T, K>(
    mut mic: Box<dyn Aufnahme>,
    output: Arc<dyn Ausgabe>,
    sender: &mut S,
    receiver: &mut R,
    tools: TutorKasten,
    mut neue_werkzeuge: F,
    ende: &AtomicBool,
    regeln: &Regeln,
    stand_ok: K,
    mut melde: M,
    mut runde_fertig: T,
    mut bild_rx: Option<tokio::sync::mpsc::Receiver<Vec<u8>>>,
) -> Result<(), GeminiEnde>
where
    S: GeminiSchreiber,
    R: GeminiLeser,
    F: FnMut(DateTime<FixedOffset>) -> Result<TutorKasten, String>,
    K: Fn() -> bool,
    M: FnMut(Meldung),
    T: FnMut(&str, &str, DateTime<FixedOffset>, &TutorKasten, Messung) -> Result<(), String>,
{
    let _stiller = Stiller(Arc::clone(&output));
    let mut tick = tokio::time::interval(Duration::from_millis(40));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut last_input = Instant::now();
    let mut activity = last_input;
    let mut since = Local::now().fixed_offset();
    let mut question = String::new();
    let mut answer = String::new();
    let mut first_call = true;
    // The turn as it is measured (TE5): from the first heard word to its end, the same fields
    // as for the API and the subscription (`lern_core::gefuehrt::LiveZug`).
    let mut zug = LiveZug::default();
    let mut zug_beginn = Instant::now();
    let mut tor = EchoTor::neu(regeln);
    let mut umrechner = PcmUmrechner::neu(LIVE_AUS_RATE, output.rate());
    let mut stimme_bis = Instant::now();
    // What it said while its voice is audible, so its echo never starts his turn (as `Ohr::tutor_echo`).
    let mut echo = String::new();
    let mut spricht_gerade = false;
    let mut warte_auf_ausgabe = false;
    let mut tools = Some(tools);
    let mut abgebrochen = HashSet::new();
    let mut wartend: VecDeque<Result<Option<Live>, TutorFehler>> = VecDeque::new();
    let mut leser_ende = false;

    let mut abschluss = |question: &mut String,
                         answer: &mut String,
                         first_call: &mut bool,
                         since: &mut DateTime<FixedOffset>,
                         tools: &mut Option<TutorKasten>,
                         zug: &mut LiveZug,
                         zug_beginn: &mut Instant|
     -> Result<(), GeminiEnde> {
        let Some(kasten) = tools.as_mut() else {
            return Ok(());
        };
        if !question.is_empty()
            || !answer.is_empty()
            || !*first_call
            || !kasten.karten().is_empty()
            || !kasten.vorhaben().is_empty()
        {
            let dauer = ms_seit(*zug_beginn);
            let messung = std::mem::take(zug).messung(dauer, GEMINI_LIVE_MODELL);
            runde_fertig(question, answer, *since, kasten, messung)
                .map_err(|_| GeminiEnde::Ausweichen)?;
            *zug_beginn = Instant::now();
            question.clear();
            answer.clear();
            *first_call = true;
            *since = Local::now().fixed_offset();
            *kasten = neue_werkzeuge(*since).map_err(|_| GeminiEnde::Ausweichen)?;
        }
        Ok(())
    };

    let ergebnis: Result<(), GeminiEnde> = loop {
        tokio::select! {
            _ = tick.tick() => {
                if ende.load(Ordering::SeqCst) {
                    break Ok(());
                }
                if warte_auf_ausgabe && output.uebrig() == 0 {
                    warte_auf_ausgabe = false;
                    spricht_gerade = false;
                    melde(Meldung::Nichts);
                }
                if crate::tutor_lektion::vorbereitung_laeuft() {
                    activity = Instant::now();
                }
                if !stand_ok() || activity.elapsed() >= Duration::from_secs(regeln.aus_nach_s) {
                    melde(Meldung::Aus);
                    break Ok(());
                }
                let chunk = mic.nimm();
                if !chunk.mono.is_empty() {
                    last_input = Instant::now();
                    let rest = output.uebrig();
                    let rate = output.rate();
                    if rest > 0 && rate > 0 {
                        let laenge = rest as f64 / f64::from(rate);
                        stimme_bis =
                            Instant::now() + Duration::from_secs_f64(laenge) + ECHO_NACHLAUF;
                    }
                    // Google hears its own voice from loud speakers as the user and stops itself.
                    let pcm = audio::auf_16k(&chunk.mono, chunk.rate);
                    let pcm = tor.durch(&pcm, Instant::now() < stimme_bis);
                    if pcm.is_empty() {
                        continue;
                    }
                    match tokio::time::timeout(Duration::from_secs(5), sender.sende_ton(&pcm)).await
                    {
                        Ok(Ok(())) => {}
                        _ => break Err(GeminiEnde::Ausweichen),
                    }
                } else if last_input.elapsed() >= STUMM_NACH {
                    break Err(GeminiEnde::Geraet(MIKROFON_WEG.into()));
                }
            }
            bild = async {
                match bild_rx.as_mut() {
                    Some(rx) => rx.recv().await,
                    None => std::future::pending().await,
                }
            } => {
                if let Some(jpeg) = bild {
                    if let Ok(Ok(())) =
                        tokio::time::timeout(Duration::from_secs(5), sender.sende_bild(&jpeg)).await
                    {
                        activity = Instant::now();
                    }
                }
            }
            event = async {
                match wartend.pop_front() {
                    Some(ev) => ev,
                    None => receiver.naechstes().await,
                }
            } => {
                let item = match event {
                    Ok(Some(item)) => item,
                    _ => break Err(GeminiEnde::Ausweichen),
                };
                match item {
                    Live::Ton(bytes) => {
                        activity = Instant::now();
                        if !spricht_gerade && Instant::now() >= stimme_bis {
                            echo.clear();
                        }
                        let pcm = umrechner.verarbeite(&bytes);
                        if !pcm.is_empty() {
                            stimme_bis = stimme_bis.max(Instant::now() + ECHO_NACHLAUF);
                            output.gib(&pcm);
                        }
                        warte_auf_ausgabe = false;
                        if !spricht_gerade {
                            spricht_gerade = true;
                            melde(Meldung::Spricht { text: None });
                        }
                    }
                    Live::Gehoert(fragment) => {
                        // #2255: Google transcribes its own voice from loud speakers; like the chain,
                        // only a word it did not say starts his turn while it is audible.
                        // Until his own word comes through, his question still stands and only the answer grows.
                        if (question.is_empty() || !answer.is_empty())
                            && Instant::now() < stimme_bis
                            && !hat_eigenes_wort(&fragment, &echo)
                        {
                            continue;
                        }
                        activity = Instant::now();
                        warte_auf_ausgabe = false;
                        spricht_gerade = false;
                        // New user speech while a model answer was already in flight closes that turn.
                        if !answer.is_empty() {
                            if let Err(e) = abschluss(&mut question, &mut answer, &mut first_call, &mut since, &mut tools, &mut zug, &mut zug_beginn) {
                                break Err(e);
                            }
                        }
                        if question.is_empty() {
                            zug_beginn = Instant::now();
                            melde(Meldung::Beginnt {
                                ausloeser: "gemini".into(),
                                text: fragment.clone(),
                                pegel_db: 0,
                            });
                        }
                        question.push_str(&fragment);
                        melde(Meldung::Teil { text: question.clone() });
                    }
                    Live::Gesagt(fragment) => {
                        activity = Instant::now();
                        zug.gesagt(ms_seit(zug_beginn));
                        // Its transcription comes in deltas that may split a word; only a new turn gets a space.
                        if !spricht_gerade && Instant::now() >= stimme_bis {
                            echo.clear();
                        } else if answer.is_empty() && !echo.is_empty() {
                            echo.push(' ');
                        }
                        echo.push_str(&fragment);
                        answer.push_str(&fragment);
                        warte_auf_ausgabe = false;
                        spricht_gerade = true;
                        melde(Meldung::Spricht { text: Some(answer.clone()) });
                    }
                    Live::WerkzeugeAbgebrochen(ids) => {
                        activity = Instant::now();
                        abgebrochen.extend(ids.iter().filter(|id| !id.is_empty()).cloned());
                        sender.verwerfe(&ids);
                    }
                    Live::Werkzeuge(calls) => {
                        activity = Instant::now();
                        let calls: Vec<_> = calls
                            .into_iter()
                            .filter(|c| c.id.is_empty() || !abgebrochen.contains(&c.id))
                            .collect();
                        if calls.is_empty() {
                            continue;
                        }
                        let Some(mut kasten) = tools.take() else {
                            break Err(GeminiEnde::Ausweichen);
                        };
                        if first_call {
                            kasten = kasten.mit_auftrag(&question);
                            first_call = false;
                        }
                        let von = ms_seit(zug_beginn);
                        let mut neu_abgebrochen = Vec::new();
                        let ergebnis = {
                            let antwort = sender.antworte(kasten, &calls);
                            tokio::pin!(antwort);
                            let frist = tokio::time::sleep(WERKZEUG_TIMEOUT);
                            tokio::pin!(frist);
                            loop {
                                tokio::select! {
                                    res = &mut antwort => break res.map_err(|_| GeminiEnde::Ausweichen),
                                    _ = &mut frist => break Err(GeminiEnde::Ausweichen),
                                    ev = receiver.naechstes(), if !leser_ende => {
                                        match ev {
                                            Ok(Some(Live::WerkzeugeAbgebrochen(ids))) => {
                                                for id in ids {
                                                    if !id.is_empty() {
                                                        abgebrochen.insert(id.clone());
                                                        neu_abgebrochen.push(id);
                                                    }
                                                }
                                            }
                                            andere => {
                                                if !matches!(andere, Ok(Some(_))) {
                                                    leser_ende = true;
                                                }
                                                wartend.push_back(andere);
                                            }
                                        }
                                    }
                                }
                            }
                        };
                        if !neu_abgebrochen.is_empty() {
                            sender.verwerfe(&neu_abgebrochen);
                        }
                        match ergebnis {
                            Ok(zurueck) => tools = Some(zurueck),
                            Err(e) => break Err(e),
                        }
                        let namen: Vec<String> = calls
                            .iter()
                            .filter(|c| c.id.is_empty() || !abgebrochen.contains(&c.id))
                            .map(|c| c.name.clone())
                            .collect();
                        if !namen.is_empty() {
                            zug.werkzeuge(&namen, von, ms_seit(zug_beginn), &[]);
                        }
                    }
                    Live::Verbrauch {
                        kontext_tokens,
                        aus_tokens,
                        cache_treffer,
                        thinking_tokens,
                    } => {
                        zug.verbrauch(
                            ms_seit(zug_beginn),
                            kontext_tokens,
                            aus_tokens,
                            cache_treffer,
                            thinking_tokens,
                        );
                    }
                    Live::Unterbrochen => {
                        activity = Instant::now();
                        umrechner = PcmUmrechner::neu(LIVE_AUS_RATE, output.rate());
                        output.still();
                        let war_aktiv = spricht_gerade || warte_auf_ausgabe || !answer.is_empty();
                        spricht_gerade = false;
                        warte_auf_ausgabe = false;
                        if !answer.is_empty() {
                            if let Err(e) = abschluss(&mut question, &mut answer, &mut first_call, &mut since, &mut tools, &mut zug, &mut zug_beginn) {
                                break Err(e);
                            }
                        }
                        if war_aktiv {
                            melde(Meldung::Nichts);
                        }
                    }
                    Live::Fertig => {
                        let rest = umrechner.beende();
                        if !rest.is_empty() {
                            output.gib(&rest);
                        }
                        output.freigeben();
                        if let Err(e) = abschluss(&mut question, &mut answer, &mut first_call, &mut since, &mut tools, &mut zug, &mut zug_beginn) {
                            break Err(e);
                        }
                        if spricht_gerade && output.uebrig() > 0 {
                            warte_auf_ausgabe = true;
                        } else {
                            spricht_gerade = false;
                            warte_auf_ausgabe = false;
                            melde(Meldung::Nichts);
                        }
                    }
                    Live::Kosten(_) => {} // Already booked by LiveEmpfaenger.
                }
            }
        }
    };
    let flush = abschluss(
        &mut question,
        &mut answer,
        &mut first_call,
        &mut since,
        &mut tools,
        &mut zug,
        &mut zug_beginn,
    );
    match ergebnis {
        Ok(()) => flush,
        Err(e) => Err(e),
    }
}

async fn conversation(
    app: &tauri::AppHandle,
    wach: Option<Arc<dyn Ausgabe>>,
    ende: &AtomicBool,
    kanal: &Channel<Meldung>,
    regeln: &Regeln,
    turn: &Channel<LiveTurn>,
) -> Result<(), GeminiEnde> {
    let vault =
        crate::aktueller_vault(&app.state::<AppState>()).map_err(|_| GeminiEnde::Ausweichen)?;
    let key = gemini_key(app).await?;
    let client = GeminiLive::neu(
        &key,
        GeminiLiveKonfig {
            unterbrechen: regeln.unterbrechen_erlaubt,
            stimme: regeln.gemini_stimme.clone(),
            ..Default::default()
        },
    );
    drop(key);

    let tutor = app.state::<TutorState>();
    let stand = tutor.frei_stand.load(Ordering::SeqCst);
    let (history, chat_brett, sitzung) = {
        let chat = sperre(&tutor.frei);
        (
            fuer_modell(chat.verlauf()),
            chat.brett().map(str::to_string),
            chat.id(),
        )
    };
    let since = Local::now().fixed_offset();
    let skills = skills::waehle(skills::FREI);
    let view = lern_core::buehne::zustand_frisch(&vault, since).unwrap_or_default();
    let kontext = live_frei_kontext(&vault, view, chat_brett.as_deref());
    let tools = live_werkzeuge_aus_kontext(&vault, &skills, &kontext, since)
        .map_err(|_| GeminiEnde::Ausweichen)?;
    let (context, didaktik) = live_kontext_aus_frei(&vault, &kontext, &history, since);
    let system_zusatz = crate::tutor_frei::assembler_system_zusatz(&vault, sitzung, "", None, &[]);
    let (mut sender, mut receiver) = tokio::time::timeout(
        Duration::from_secs(15),
        client.verbinde_mit_zusatz(
            &vault,
            &tools,
            &skills,
            &context,
            &history,
            &system_zusatz,
            didaktik.as_ref(),
        ),
    )
    .await
    .map_err(|_| GeminiEnde::Ausweichen)?
    .map_err(|_| GeminiEnde::Ausweichen)?;

    let mic = app
        .state::<SpracheState>()
        .mikrofon
        .starte()
        .map_err(GeminiEnde::Geraet)?;
    let output: Arc<dyn Ausgabe> = match wach {
        Some(w) => w,
        None => oeffne_wach().map_err(|_| GeminiEnde::Ausweichen)?,
    };

    let (bild_tx, bild_rx) = tokio::sync::mpsc::channel(4);
    let _live_bild_wache = app
        .state::<crate::kamera::KameraState>()
        .verbinde_live_bild(bild_tx);
    let vault_neu = vault.clone();
    let skills_neu = skills.clone();
    let brett_neu = chat_brett.clone();
    gemini_loop_mit_bild(
        mic,
        output,
        &mut sender,
        &mut receiver,
        tools,
        move |zeit| live_werkzeuge(&vault_neu, &skills_neu, brett_neu.as_deref(), zeit),
        ende,
        regeln,
        || stand == tutor.frei_stand.load(Ordering::SeqCst),
        |m| {
            let _ = kanal.send(m);
        },
        |question, answer, seit, tools, messung| {
            // RM1: the model heard it already (its prompt says so); the next session starts with it.
            let _ = lern_core::redemenge::befolge(&vault, question);
            if !question.is_empty() || !answer.is_empty() {
                merke(
                    &tutor,
                    &vault,
                    stand,
                    seit,
                    question,
                    answer,
                    GEMINI_LIVE_MODELL,
                    "",
                    // MA2/TE5: the model the server accepted at setup, and the turn as measured
                    // (time, tools, what the model read and wrote).
                    Some(&messung),
                )?;
            }
            let jetzt = Local::now().fixed_offset();
            let brett = aktuelles_brett(&vault, chat_brett.as_deref(), jetzt);
            // FW1: a larger formula the voice said stands on the board too and is highlighted; a failure only loses the tile.
            if let Some(b) = brett.as_deref().filter(|_| !answer.is_empty()) {
                if let Ok((n, gezeigt)) =
                    lern_core::bretter::chat_formel::auflegen_gesprochen_und_zeigen(
                        &vault, b, answer, seit, jetzt,
                    )
                {
                    if n > 0 || gezeigt {
                        let _ = tauri::Emitter::emit(app, crate::brett::VERLAUF_EREIGNIS, ());
                    }
                }
            }
            // KW6: start building any tiles the tutor ordered (`kachel_auftrag`) in this turn.
            if let Some(b) = brett.as_deref() {
                crate::bauen::anstossen(app, &vault, b);
            }
            let vorhaben = merke_vorhaben(&tutor, stand, tools.vorhaben().to_vec());
            if stand == tutor.frei_stand.load(Ordering::SeqCst) {
                let _ = turn.send(LiveTurn {
                    karten: tools.karten().to_vec(),
                    vorhaben,
                });
            }
            Ok(())
        },
        Some(bild_rx),
    )
    .await
}

fn live_werkzeuge(
    vault: &lern_core::Vault,
    skills: &[skills::Skill],
    fallback_brett: Option<&str>,
    zeit: DateTime<FixedOffset>,
) -> Result<TutorKasten, String> {
    let view = lern_core::buehne::zustand_frisch(vault, zeit).unwrap_or_default();
    let fallback = fallback_brett.filter(|_| view.ansicht != "dateien");
    let kontext = live_frei_kontext(vault, view, fallback);
    live_werkzeuge_aus_kontext(vault, skills, &kontext, zeit)
}

#[cfg(test)]
fn live_werkzeuge_aus_view(
    vault: &lern_core::Vault,
    skills: &[skills::Skill],
    view: lern_core::buehne::Zustand,
    fallback_brett: Option<&str>,
    zeit: DateTime<FixedOffset>,
) -> Result<TutorKasten, String> {
    let kontext = live_frei_kontext(vault, view, fallback_brett);
    live_werkzeuge_aus_kontext(vault, skills, &kontext, zeit)
}

fn live_werkzeuge_aus_kontext(
    vault: &lern_core::Vault,
    skills: &[skills::Skill],
    kontext: &FreiKontext,
    zeit: DateTime<FixedOffset>,
) -> Result<TutorKasten, String> {
    let grenze = aktive_grenze(vault, kontext, zeit);
    let kasten = TutorKasten::neu(vault.clone(), skills, zeit)?
        .mit_grenze(grenze)
        .mit_begleit(kontext.begleit.as_deref().cloned())
        .mit_offener_datei(kontext.datei.clone())
        .mit_offenem_brett(
            kontext
                .struktur
                .is_none()
                .then(|| kontext.brett.as_ref().map(|b| b.id.clone()))
                .flatten(),
        );
    Ok(if sperre_zeige_pdf(kontext, true, "") {
        kasten.ohne_pdf_buehne()
    } else {
        kasten
    })
}

fn brett_aus_view(
    view: &lern_core::buehne::Zustand,
    fallback: Option<&str>,
) -> Option<lern_core::buehne::BrettSicht> {
    view.brett
        .clone()
        .or_else(|| view.links.as_ref().and_then(|l| l.brett.clone()))
        .or_else(|| {
            fallback.map(|id| lern_core::buehne::BrettSicht {
                id: id.to_string(),
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            })
        })
}

fn aktuelles_brett(
    vault: &lern_core::Vault,
    fallback: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Option<String> {
    let view = lern_core::buehne::zustand_frisch(vault, jetzt).unwrap_or_default();
    let fallback = fallback.filter(|_| view.ansicht != "dateien");
    brett_aus_view(&view, fallback).map(|b| b.id)
}

fn pdf_aus_befehl(
    befehl: Option<&lern_core::buehne::Befehl>,
) -> Option<lern_core::buehne::PdfStelle> {
    match befehl {
        Some(lern_core::buehne::Befehl::Pdf {
            datei,
            seite,
            markiere,
        }) => Some(lern_core::buehne::PdfStelle {
            datei: datei.clone(),
            seite: *seite,
            markierung: markiere.clone(),
        }),
        _ => None,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PdfDateiFund {
    Gefunden { kennung: String, pfad: String },
    Gesperrt,
    NichtIndiziert,
}

fn datei_fuer_pfad(vault: &lern_core::Vault, pfad: &str) -> PdfDateiFund {
    let ziel = norm_pfad(pfad);
    if ziel.is_empty() {
        return PdfDateiFund::NichtIndiziert;
    }
    let ziel_name = lern_core::pdf::name_von(&ziel);
    let Ok(vaults) = lern_core::dateien::vaults(vault) else {
        return PdfDateiFund::Gesperrt;
    };
    let mut name_treffer = Vec::new();
    for dv in vaults.into_iter().filter(|d| d.pfad.is_some()) {
        let Ok(dateien) = lern_core::dateien::dateien(vault, dv.id) else {
            return PdfDateiFund::Gesperrt;
        };
        for d in dateien {
            if d.pfad == ziel {
                return match lern_core::dateien::tutor::finde(vault, d.kennung) {
                    Ok(f) => PdfDateiFund::Gefunden {
                        kennung: f.datei.kennung.to_string(),
                        pfad: f.datei.pfad,
                    },
                    Err(_) => PdfDateiFund::Gesperrt,
                };
            }
            if !ziel.contains('/')
                && lern_core::pdf::name_von(&d.pfad).eq_ignore_ascii_case(ziel_name)
            {
                name_treffer.push(d.kennung);
            }
        }
    }
    match name_treffer.as_slice() {
        [einzige] => match lern_core::dateien::tutor::finde(vault, *einzige) {
            Ok(f) => PdfDateiFund::Gefunden {
                kennung: f.datei.kennung.to_string(),
                pfad: f.datei.pfad,
            },
            Err(_) => PdfDateiFund::Gesperrt,
        },
        [] => PdfDateiFund::NichtIndiziert,
        mehrere => {
            if mehrere
                .iter()
                .any(|id| lern_core::dateien::tutor::finde(vault, *id).is_err())
            {
                PdfDateiFund::Gesperrt
            } else {
                PdfDateiFund::NichtIndiziert
            }
        }
    }
}

fn norm_pfad(pfad: &str) -> String {
    pfad.trim()
        .replace('\\', "/")
        .trim_start_matches('/')
        .to_string()
}

fn blatt_aus_view(
    vault: &lern_core::Vault,
    pdf_pfade: &[String],
    lektion_id: Option<&str>,
    fach_hint: Option<&str>,
) -> Option<String> {
    if pdf_pfade.is_empty() && lektion_id.is_none() {
        return None;
    }
    let (pruefungen, _) =
        lern_core::objekte::list(vault, lern_core::objekte::Typ::Pruefung).ok()?;
    let norm_pdf: Vec<String> = pdf_pfade.iter().map(|p| norm_pfad(p)).collect();
    let mut exakt = Vec::new();
    let mut name_treffer = Vec::new();
    let mut lektion_treffer = None;

    for o in pruefungen {
        if lern_core::altpruefung::verdeckt(&o.doc) {
            continue;
        }
        let Some(id) = o.id() else {
            continue;
        };
        let fach_passt = fach_hint.is_none_or(|f| o.doc.get_str("fach") == Some(f));
        if let Some(link) = o.doc.get_str("link") {
            let datei = link.trim().split('#').next().unwrap_or_default().trim();
            if !datei.is_empty() && !datei.contains("://") {
                let norm_link = norm_pfad(datei);
                let link_name = lern_core::pdf::name_von(&norm_link);
                let exakt_pfad =
                    norm_link.contains('/') && norm_pdf.iter().any(|p| p == &norm_link);
                let name_passt = norm_pdf.iter().any(|p| {
                    if norm_link.contains('/') && p.contains('/') {
                        p == &norm_link
                    } else {
                        lern_core::pdf::name_von(p).eq_ignore_ascii_case(link_name)
                    }
                });
                if exakt_pfad {
                    if fach_passt {
                        exakt.push(id.to_string());
                    }
                } else if fach_passt && name_passt {
                    name_treffer.push(id.to_string());
                }
            }
        }
        if lektion_treffer.is_none() {
            if let Some(lek) = lektion_id {
                if let Ok(p) = lern_core::altpruefung::Pruefung::from_document(&o.doc) {
                    if p.teilaufgaben
                        .iter()
                        .any(|t| t.lektionen.iter().any(|l| l == lek))
                    {
                        lektion_treffer = Some(id.to_string());
                    }
                }
            }
        }
    }
    if let [einzige] = exakt.as_slice() {
        return Some(einzige.clone());
    }
    if let [einzige] = name_treffer.as_slice() {
        return Some(einzige.clone());
    }
    lektion_treffer
}

fn live_frei_kontext(
    vault: &lern_core::Vault,
    view: lern_core::buehne::Zustand,
    chat_brett: Option<&str>,
) -> FreiKontext {
    // Fail-closed: if the held-back PDF list cannot be read, treat every PDF as hidden.
    let verdeckt = lern_core::steuerung::zurueckgehaltene_pdfs(vault).ok();
    let ist_verdeckt = |pfad: &str| {
        verdeckt
            .as_ref()
            .is_none_or(|v| lern_core::steuerung::pdf_verdeckt(v, pfad))
    };
    let pdf = view
        .pdf
        .clone()
        .or_else(|| view.links.as_ref().and_then(|left| left.pdf.clone()))
        .or_else(|| pdf_aus_befehl(view.buehne.as_ref()))
        .or_else(|| {
            view.links
                .as_ref()
                .and_then(|left| pdf_aus_befehl(left.buehne.as_ref()))
        })
        .filter(|p| !ist_verdeckt(&p.datei));
    let lektion_id = view.lektion.as_ref().and_then(|l| {
        let id: lern_core::Id = l.id.parse().ok()?;
        let verborgen = lern_core::steuerung::ist_zurueckgehalten(vault, id).unwrap_or(true);
        (!verborgen).then_some(l.id.clone())
    });
    let brett = brett_aus_view(&view, chat_brett.filter(|_| view.ansicht != "dateien"));
    let kopf = brett
        .as_ref()
        .and_then(|b| lern_core::bretter::fuer_tutor(vault, &b.id).ok());

    let begleit_ort = kopf
        .as_ref()
        .and_then(|k| k.begleit.as_deref())
        .and_then(|b| lern_core::bretter::begleit::quelle_ort(vault, b).ok())
        .filter(|ort| {
            !ort.pfad.is_empty()
                && !ist_verdeckt(&ort.pfad)
                && match ort.datei.as_ref() {
                    Some(d) => lern_core::dateien::tutor::finde(vault, d.kennung).is_ok(),
                    None => !matches!(datei_fuer_pfad(vault, &ort.pfad), PdfDateiFund::Gesperrt),
                }
        });

    let pdf_fund = pdf.as_ref().map(|p| datei_fuer_pfad(vault, &p.datei));
    let pdf_gesperrt = matches!(pdf_fund, Some(PdfDateiFund::Gesperrt));
    let pdf_datei = match &pdf_fund {
        Some(PdfDateiFund::Gefunden { kennung, pfad }) => Some((kennung.as_str(), pfad.as_str())),
        _ => None,
    };

    let zum_brett_datei = kopf
        .as_ref()
        .and_then(|k| lern_core::bretter::uebung::blatt::zum_brett(vault, &k.id).ok()?)
        .and_then(|b| b.datei)
        .and_then(|id| lern_core::dateien::tutor::finde(vault, id).ok())
        .filter(|f| !ist_verdeckt(&f.datei.pfad));

    let datei_mit_pfad = begleit_ort
        .as_ref()
        .and_then(|ort| {
            ort.datei
                .as_ref()
                .map(|d| (d.kennung.to_string(), ort.pfad.clone()))
        })
        .or_else(|| pdf_datei.map(|(k, p)| (k.to_string(), p.to_string())))
        .or_else(|| {
            if pdf.is_some() {
                return None;
            }
            zum_brett_datei
                .as_ref()
                .map(|f| (f.datei.kennung.to_string(), f.datei.pfad.clone()))
        });
    let datei = datei_mit_pfad.as_ref().map(|(id, _)| id.clone());

    let begleit_kandidat = if let Some(ort) = begleit_ort {
        let mut b = Begleit {
            datei: ort.pfad,
            kennung: ort.datei.map(|d| d.kennung.to_string()),
            ..Default::default()
        };
        if !pdf_gesperrt {
            if let Some(p) = pdf.as_ref().filter(|p| b.ist_offen(&p.datei)) {
                b.seite = Some(p.seite);
                b.text = p.markierung.as_ref().and_then(|m| m.text.clone());
                b.bereich = p.markierung.as_ref().and_then(|m| m.bereich);
            }
        }
        b.sauber().map(Box::new)
    } else if kopf.is_some() && !pdf_gesperrt {
        pdf.as_ref().and_then(|p| {
            Begleit {
                datei: p.datei.clone(),
                kennung: pdf_datei.map(|(k, _)| k.to_string()),
                seite: Some(p.seite),
                text: p.markierung.as_ref().and_then(|m| m.text.clone()),
                bereich: p.markierung.as_ref().and_then(|m| m.bereich),
                ..Default::default()
            }
            .sauber()
            .map(Box::new)
        })
    } else {
        None
    };

    let fach_vorab = kopf
        .as_ref()
        .and_then(|k| k.fach.clone())
        .or_else(|| {
            let id: lern_core::Id = lektion_id.as_deref()?.parse().ok()?;
            lern_core::objekte::find(vault, id)
                .ok()??
                .doc
                .get_str("fach")
                .map(str::to_string)
        })
        .or_else(|| {
            let cortex = kopf.as_ref()?.cortex.as_deref()?;
            lern_core::bretter::protokoll::fach_des_cortex(vault, cortex)
                .ok()?
                .map(|id| id.to_string())
        });

    let mut pdf_pfade = Vec::new();
    if !pdf_gesperrt {
        if let Some(p) = &pdf {
            pdf_pfade.push(p.datei.clone());
        }
    }
    if let Some((_, pfad)) = &datei_mit_pfad {
        if !ist_verdeckt(pfad) && !pdf_pfade.contains(pfad) {
            pdf_pfade.push(pfad.clone());
        }
    }
    if let Some(f) = &zum_brett_datei {
        if !pdf_pfade.contains(&f.datei.pfad) {
            pdf_pfade.push(f.datei.pfad.clone());
        }
    }
    if let Some(k) = &kopf {
        if let Ok(Some(offen)) = lern_core::bretter::uebung::blatt::offene(vault) {
            if offen.brett == k.id {
                if let Some(name) = offen.blatt {
                    if !ist_verdeckt(&name) && !pdf_pfade.contains(&name) {
                        pdf_pfade.push(name);
                    }
                }
            }
        }
    }
    let blatt = blatt_aus_view(
        vault,
        &pdf_pfade,
        lektion_id.as_deref(),
        fach_vorab.as_deref(),
    );

    let fach = fach_vorab.or_else(|| {
        let id: lern_core::Id = blatt.as_deref()?.parse().ok()?;
        lern_core::objekte::find(vault, id)
            .ok()??
            .doc
            .get_str("fach")
            .map(str::to_string)
    });

    let ansicht = if view.ansicht == "tutor-seite"
        || (view.ansicht.is_empty() && begleit_kandidat.is_some())
    {
        "tutor".to_string()
    } else {
        view.ansicht
    };

    let mut kontext = FreiKontext {
        ansicht,
        fach,
        blatt,
        brett,
        datei,
        begleit: begleit_kandidat,
        vorlesen_an: Some(true),
        ..Default::default()
    };
    kontext.begleit = begleit_lage(vault, &kontext, "", true, Zweck::Gespraech);
    kontext
}

/// What Gemini Live starts with, like a typed question of the chain (LW3): the view and the board
/// on screen, else the board of the open chat (a lesson runs there even when the window has not
/// reported it), and where the lesson on that board stands. The chat itself is the history.
fn live_kontext_aus_frei(
    vault: &lern_core::Vault,
    kontext: &FreiKontext,
    verlauf: &[lern_ki_http::Austausch],
    jetzt: DateTime<FixedOffset>,
) -> (String, Option<lern_core::didaktik_policy::DidaktikState>) {
    let mut text = frage_kontext(vault, kontext, jetzt);
    text.push_str(&crate::tutor_frei::vorbereitungen_zeilen(vault, jetzt));
    let didaktik = didaktik_zustand(vault, kontext, verlauf, None, Zweck::Gespraech);
    (text, didaktik)
}

#[cfg(test)]
fn live_kontext_mit_didaktik(
    vault: &lern_core::Vault,
    view: lern_core::buehne::Zustand,
    chat_brett: Option<&str>,
    verlauf: &[lern_ki_http::Austausch],
    jetzt: DateTime<FixedOffset>,
) -> (String, Option<lern_core::didaktik_policy::DidaktikState>) {
    let kontext = live_frei_kontext(vault, view, chat_brett);
    live_kontext_aus_frei(vault, &kontext, verlauf, jetzt)
}

#[cfg(test)]
fn live_kontext(
    vault: &lern_core::Vault,
    view: lern_core::buehne::Zustand,
    chat_brett: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> String {
    live_kontext_mit_didaktik(vault, view, chat_brett, &[], jetzt).0
}

/// Runs a Gemini Live session and falls back via `lern_core::ki::ausweichen()` on Gemini failure.
async fn fuehre_gemini_aus<G, L, LF, M>(
    ende: Arc<AtomicBool>,
    ende_wecker: Arc<tokio::sync::Notify>,
    lokal_da: bool,
    gespraech: G,
    starte_ersatz: L,
    mut melde: M,
) where
    G: Future<Output = Result<(), GeminiEnde>>,
    L: FnOnce(Arc<AtomicBool>) -> LF,
    LF: Future<Output = Result<(), String>>,
    M: FnMut(Meldung),
{
    let stopped = async {
        loop {
            let warten = ende_wecker.notified();
            tokio::pin!(warten);
            warten.as_mut().enable();
            if ende.load(Ordering::SeqCst) {
                return;
            }
            warten.await;
        }
    };
    let result = tokio::select! {
        biased;
        _ = stopped => return,
        result = gespraech => result,
    };
    if ende.load(Ordering::SeqCst) {
        return;
    }
    match result {
        Ok(()) => {}
        Err(GeminiEnde::Geraet(text)) => {
            melde(Meldung::Fehler { text });
        }
        Err(GeminiEnde::Ausweichen) => {
            if let Some(weg) = ausweichen_nach_gemini(lokal_da) {
                melde(Meldung::Hinweis {
                    text: weg.ansage().into(),
                });
                if let Err(text) = starte_ersatz(Arc::clone(&ende)).await {
                    melde(Meldung::Fehler { text });
                }
                return;
            }
            melde(Meldung::Fehler {
                text: KEIN_WEG.into(),
            });
        }
    }
    ende.store(true, Ordering::SeqCst);
}

pub(super) async fn start(
    app: tauri::AppHandle,
    state: tauri::State<'_, LiveState>,
    regeln: Option<Regeln>,
    kanal: Channel<Meldung>,
    turn: Channel<LiveTurn>,
) -> Result<(), String> {
    let (variante, ordner) = crate::sprache::aktives_modell(&app)?;
    let regeln = regeln.unwrap_or_default();
    halte_wach(&state.wach, oeffne_wach);
    let wach = sperre(&state.wach).clone();
    let ende = beginne(&state)?;
    let ende_wecker = Arc::clone(&state.ende_wecker);
    let satz = Arc::clone(&state.satz);
    let lokal_da = variante.vorhanden(&ordner);
    tauri::async_runtime::spawn(async move {
        let ende_lauf = Arc::clone(&ende);
        let app_ersatz = app.clone();
        let kanal_ersatz = kanal.clone();
        let kanal_melde = kanal.clone();
        let regeln_ersatz = regeln.clone();
        fuehre_gemini_aus(
            ende,
            ende_wecker,
            lokal_da,
            conversation(&app, wach, &ende_lauf, &kanal, &regeln, &turn),
            move |ende_lokal| async move {
                starte_lokal(
                    variante,
                    ordner,
                    &app_ersatz.state::<SpracheState>(),
                    satz,
                    ende_lokal,
                    regeln_ersatz,
                    // Fallback path after a Gemini failure: no latency measurement.
                    None,
                    kanal_ersatz,
                )
                .await
            },
            move |m| {
                let _ = kanal_melde.send(m);
            },
        )
        .await;
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sprache::Aufgenommen;
    use lern_core::dialog::WerkzeugAufruf;
    use lern_core::ki::KiFehler;
    use lern_core::Vault;
    use std::collections::VecDeque;
    use std::sync::Mutex;

    fn warte_auf<T>(f: impl Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    struct FakeMic {
        chunks: VecDeque<Vec<f32>>,
        /// Set once all chunks are taken, so a loop with a silent stream ends.
        fertig: Option<Arc<AtomicBool>>,
        /// Gives nothing until this output holds voice, so an echo test does not hang on the
        /// order in which the loop's `select!` takes the first mic tick and the voice event.
        nach_stimme: Option<Arc<FakeAusgabe>>,
    }

    impl Aufnahme for FakeMic {
        fn beende(self: Box<Self>) -> Aufgenommen {
            unreachable!()
        }

        fn nimm(&mut self) -> Aufgenommen {
            if self.nach_stimme.as_ref().is_some_and(|a| a.uebrig() == 0) {
                return Aufgenommen {
                    mono: Vec::new(),
                    rate: 16_000,
                };
            }
            let mono = self.chunks.pop_front().unwrap_or_else(|| {
                if let Some(f) = &self.fertig {
                    f.store(true, Ordering::SeqCst);
                }
                vec![0.0; 160]
            });
            Aufgenommen { mono, rate: 16_000 }
        }
    }

    #[derive(Default)]
    struct FakeAusgabe {
        gespielt: Mutex<Vec<f32>>,
        gestillt: Mutex<usize>,
        freigegeben: Mutex<usize>,
        /// Queued and not played: a fake device never takes anything.
        rest: Mutex<usize>,
        /// Device rate; `0` means `24_000` Hz.
        aus_rate: u32,
    }

    impl Ausgabe for FakeAusgabe {
        fn gib(&self, pcm: &[f32]) {
            sperre(&self.gespielt).extend_from_slice(pcm);
            *sperre(&self.rest) += pcm.len();
        }
        fn freigeben(&self) {
            *sperre(&self.freigegeben) += 1;
        }
        fn uebrig(&self) -> usize {
            *sperre(&self.rest)
        }
        fn rate(&self) -> u32 {
            if self.aus_rate == 0 {
                24_000
            } else {
                self.aus_rate
            }
        }
        fn still(&self) {
            *sperre(&self.gestillt) += 1;
            *sperre(&self.rest) = 0;
        }
    }

    struct FakeSchreiber {
        ton_samples: Arc<Mutex<usize>>,
        /// Loudest sample sent, to tell echo from silence.
        ton_spitze: Arc<Mutex<f32>>,
        ausgefuehrt: Arc<Mutex<Vec<String>>>,
        beantwortet: std::collections::HashSet<String>,
    }

    impl GeminiSchreiber for FakeSchreiber {
        fn sende_ton<'a>(&'a mut self, pcm: &'a [f32]) -> LiveFuture<'a, Result<(), HttpFehler>> {
            *sperre(&self.ton_samples) += pcm.len();
            let spitze = pcm.iter().fold(0.0f32, |m, p| m.max(p.abs()));
            let mut s = sperre(&self.ton_spitze);
            *s = s.max(spitze);
            Box::pin(async { Ok(()) })
        }

        fn antworte<'a>(
            &'a mut self,
            mut kasten: TutorKasten,
            aufrufe: &'a [WerkzeugAufruf],
        ) -> LiveFuture<'a, Result<TutorKasten, HttpFehler>> {
            use lern_core::dialog::Werkzeugkasten;
            let mut offen = Vec::new();
            for a in aufrufe {
                if !a.id.is_empty() && !self.beantwortet.insert(a.id.clone()) {
                    continue;
                }
                offen.push(a.clone());
            }
            let ausgefuehrt = Arc::clone(&self.ausgefuehrt);
            Box::pin(async move {
                let kasten = tokio::task::spawn_blocking(move || {
                    for a in &offen {
                        let res = kasten.ausfuehren(a);
                        assert!(!res.fehler, "{}: {}", a.name, res.text);
                        sperre(&ausgefuehrt).push(a.name.clone());
                    }
                    kasten
                })
                .await
                .unwrap();
                Ok(kasten)
            })
        }
    }

    struct FakeLeser {
        events: VecDeque<Result<Option<Live>, TutorFehler>>,
    }

    impl GeminiLeser for FakeLeser {
        fn naechstes(&mut self) -> LiveFuture<'_, Result<Option<Live>, TutorFehler>> {
            // Pop on first poll: select! drops the unpolled future when the tick wins, which must
            // not swallow an event (that made this test flaky).
            Box::pin(async move { self.events.pop_front().unwrap_or(Ok(None)) })
        }
    }

    /// LW3: started in the middle of a lesson, Gemini Live is told the board and the step, even
    /// when the window reported no board; the board on screen wins over the chat's.
    #[test]
    fn live_context_names_the_lesson_step_of_the_chat_board() {
        use lern_core::bretter::{plan, whiteboards};
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let jetzt = Local::now().fixed_offset();
        let kopf = whiteboards::anlegen_frei(&v, "Wellen", None, jetzt).unwrap();
        plan::plan_frei(&v, &kopf.id, "1. Eins\n2. Zwei", jetzt).unwrap();
        plan::weiter(&v, &kopf.id, jetzt).unwrap();

        let ohne = live_kontext(&v, Default::default(), None, jetzt);
        assert!(!ohne.contains("Laufende Lektion"), "{ohne}");

        let text = live_kontext(&v, Default::default(), Some(&kopf.id), jetzt);
        assert!(text.contains("Offenes Brett: Wellen"), "{text}");
        assert!(text.contains("jetzt Schritt 1 von 2: „Eins“"), "{text}");

        let anderes = whiteboards::anlegen_frei(&v, "Optik", None, jetzt).unwrap();
        let view = lern_core::buehne::Zustand {
            brett: Some(lern_core::buehne::BrettSicht {
                id: anderes.id.clone(),
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            ..Default::default()
        };
        let text = live_kontext(&v, view, Some(&kopf.id), jetzt);
        assert!(text.contains("Offenes Brett: Optik"), "{text}");
        assert!(!text.contains("Laufende Lektion"), "{text}");
    }

    /// SL2239 (#2239): resuming a lesson on the next day in Gemini Live includes the exact step,
    /// names completed chapters, forbids fast-forwarding them, and does not duplicate `stand_zeile`.
    #[test]
    fn live_context_forbids_fast_forward_on_resumed_lesson_and_does_not_duplicate_stand() {
        use lern_core::bretter::{plan, whiteboards};
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let tag1 = Local::now().fixed_offset();
        let kopf = whiteboards::anlegen_frei(&v, "Optik", None, tag1).unwrap();
        plan::plan_frei(&v, &kopf.id, "1. Reflexion\n2. Brechung\n3. Beugung", tag1).unwrap();
        plan::weiter(&v, &kopf.id, tag1).unwrap();
        plan::weiter(&v, &kopf.id, tag1 + chrono::Duration::minutes(10)).unwrap();

        let tag2 = tag1 + chrono::Duration::days(1);
        let text = live_kontext(&v, Default::default(), Some(&kopf.id), tag2);
        assert!(text.contains("jetzt Schritt 2 von 3: „Brechung“"), "{text}");
        assert!(text.contains("Schon erklärt: „Reflexion“"), "{text}");
        assert!(text.contains("Schnellvorlauf"), "{text}");
        assert_eq!(
            text.matches("Laufende Lektion auf diesem Brett,").count(),
            1,
            "stand_zeile must not be duplicated in live_kontext: {text}"
        );
    }

    #[test]
    fn live_kontext_mit_didaktik_provides_regie_and_skips_explorer() {
        use lern_core::didaktik_policy::{FormelGate, Phase, REGIE_KOPF};
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let jetzt = Local::now().fixed_offset();

        let (_, d1) = live_kontext_mit_didaktik(&v, Default::default(), None, &[], jetzt);
        let regie = d1.unwrap().system_regie();
        assert!(regie.contains(REGIE_KOPF), "{regie}");
        assert!(regie.contains("Phase 1/5"), "{regie}");

        let verlauf3: Vec<lern_ki_http::Austausch> = (0..3)
            .map(|i| lern_ki_http::Austausch {
                frage: format!("f{i}"),
                antwort: format!("a{i}"),
            })
            .collect();
        let (_, d4) = live_kontext_mit_didaktik(&v, Default::default(), None, &verlauf3, jetzt);
        let d4 = d4.unwrap();
        assert_eq!(d4.phase, Phase::Formalisierung);
        assert_eq!(d4.formel_gate, FormelGate::Unlocked);

        let explorer = lern_core::buehne::Zustand {
            ansicht: "dateien".into(),
            ..Default::default()
        };
        assert!(live_kontext_mit_didaktik(&v, explorer, None, &[], jetzt)
            .1
            .is_none());
    }

    #[test]
    fn fallback_from_gemini_follows_ausweichen_and_announces_local_or_kein_weg() {
        assert_eq!(ausweichen_nach_gemini(true), Some(Gespraechsweg::Lokal));
        assert_eq!(ausweichen_nach_gemini(false), None);

        // Gemini fails with local model present -> Lokal ansage + local fallback started.
        let ende = Arc::new(AtomicBool::new(false));
        let mut meldungen = Vec::new();
        let mut lokal_gestartet = false;
        warte_auf(fuehre_gemini_aus(
            Arc::clone(&ende),
            Arc::default(),
            true,
            async { Err(GeminiEnde::Ausweichen) },
            |_| {
                lokal_gestartet = true;
                async { Ok(()) }
            },
            |m| meldungen.push(m),
        ));
        assert!(lokal_gestartet);
        assert!(!ende.load(Ordering::SeqCst));
        assert_eq!(
            meldungen,
            [Meldung::Hinweis {
                text: Gespraechsweg::Lokal.ansage().into()
            }]
        );

        // Gemini fails without local model -> KEIN_WEG error and live mode ends.
        let ende = Arc::new(AtomicBool::new(false));
        let mut meldungen = Vec::new();
        warte_auf(fuehre_gemini_aus(
            Arc::clone(&ende),
            Arc::default(),
            false,
            async { Err(GeminiEnde::Ausweichen) },
            |_| async { panic!("must not start local without model") },
            |m| meldungen.push(m),
        ));
        assert!(ende.load(Ordering::SeqCst));
        assert_eq!(
            meldungen,
            [Meldung::Fehler {
                text: KEIN_WEG.into()
            }]
        );

        // Microphone failure reports directly without misleading fallback notice.
        let ende = Arc::new(AtomicBool::new(false));
        let mut meldungen = Vec::new();
        warte_auf(fuehre_gemini_aus(
            Arc::clone(&ende),
            Arc::default(),
            true,
            async { Err(GeminiEnde::Geraet(MIKROFON_WEG.into())) },
            |_| async { panic!("must not fall back to local mic when mic is gone") },
            |m| meldungen.push(m),
        ));
        assert!(ende.load(Ordering::SeqCst));
        assert_eq!(
            meldungen,
            [Meldung::Fehler {
                text: MIKROFON_WEG.into()
            }]
        );
    }

    #[test]
    fn fuehre_gemini_aus_aborts_under_5ms_on_stop_session() {
        warte_auf(async {
            let state = LiveState::default();
            let ende = beginne(&state).unwrap();
            let ende_wecker = Arc::clone(&state.ende_wecker);
            let (bereit_tx, bereit_rx) = tokio::sync::oneshot::channel();
            let lauf = tauri::async_runtime::spawn(async move {
                fuehre_gemini_aus(
                    ende,
                    ende_wecker,
                    true,
                    async move {
                        let _ = bereit_tx.send(());
                        std::future::pending::<Result<(), GeminiEnde>>().await
                    },
                    |_| async { panic!("must not fall back after stop_session") },
                    |_| panic!("must not emit message after stop_session"),
                )
                .await;
            });
            bereit_rx.await.unwrap();
            let start = Instant::now();
            crate::live::stop_session(&state);
            lauf.await.unwrap();
            let dauer = start.elapsed();
            assert!(
                dauer < Duration::from_millis(5),
                "fuehre_gemini_aus took {dauer:?} after stop_session, expected < 5 ms"
            );

            // Pre-stopped session must also exit immediately without missing the wakeup.
            let state2 = LiveState::default();
            let ende2 = beginne(&state2).unwrap();
            let wecker2 = Arc::clone(&state2.ende_wecker);
            crate::live::stop_session(&state2);
            let start2 = Instant::now();
            fuehre_gemini_aus(
                ende2,
                wecker2,
                true,
                std::future::pending::<Result<(), GeminiEnde>>(),
                |_| async { panic!("must not fall back when already stopped") },
                |_| panic!("must not emit message when already stopped"),
            )
            .await;
            assert!(
                start2.elapsed() < Duration::from_millis(5),
                "pre-stopped fuehre_gemini_aus must exit immediately"
            );
        });
    }

    #[test]
    fn fake_stream_executes_whiteboard_tool_once_plays_audio_and_silences_on_interrupt() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let brett = lern_core::bretter::anlegen(&vault, "Gemini Probe", None, None, None).unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();

        let raw_call = format!(
            r#"{{"toolCall":{{"functionCalls":[{{"id":"wb-1","name":"brett_lege","args":{{"brett":"{}","elemente":[{{"art":"rechnung","zeilen":[{{"links":"$E$","rechts":"$h \\\\cdot f$","herkunft":"hergeleitet"}}]}}]}}}}]}}}}"#,
            brett.id
        );
        let parsed = lern_ki_http::live_aus(&raw_call).unwrap();
        let Live::Werkzeuge(calls) = &parsed[0] else {
            panic!("expected tool calls");
        };
        let mut receiver = FakeLeser {
            events: VecDeque::from([
                Ok(Some(Live::Gehoert("Leg ein Whiteboard an.".into()))),
                Ok(Some(Live::Werkzeuge(calls.clone()))),
                Ok(Some(Live::Werkzeuge(calls.clone()))),
                Ok(Some(Live::Ton(vec![0x00, 0x40, 0x00, 0xc0]))),
                Ok(Some(Live::Gesagt("Ich habe es angelegt.".into()))),
                Ok(Some(Live::Verbrauch {
                    kontext_tokens: 52_000,
                    aus_tokens: 90,
                    cache_treffer: None,
                    thinking_tokens: None,
                })),
                Ok(Some(Live::Unterbrochen)),
                Ok(Some(Live::Fertig)),
                Ok(None),
            ]),
        };
        let ton_samples = Arc::new(Mutex::new(0));
        let ausgefuehrt = Arc::new(Mutex::new(Vec::new()));
        let mut sender = FakeSchreiber {
            ton_samples: Arc::clone(&ton_samples),
            ton_spitze: Arc::default(),
            ausgefuehrt: Arc::clone(&ausgefuehrt),
            beantwortet: std::collections::HashSet::new(),
        };
        let output = Arc::new(FakeAusgabe::default());
        let mic = Box::new(FakeMic {
            chunks: VecDeque::from([vec![0.25; 160]]),
            fertig: None,
            nach_stimme: None,
        });
        let ende = Arc::new(AtomicBool::new(false));
        let mut meldungen = Vec::new();
        let mut runden = Vec::new();
        let mut messungen = Vec::new();

        let vault_neu = vault.clone();
        let skills_neu = skills.clone();
        let res = warte_auf(gemini_loop(
            mic,
            Arc::clone(&output) as Arc<dyn Ausgabe>,
            &mut sender,
            &mut receiver,
            tools,
            move |zeit| TutorKasten::neu(vault_neu.clone(), &skills_neu, zeit),
            &ende,
            &Regeln::default(),
            || true,
            |m| meldungen.push(m),
            |q, a, _, _, m| {
                runden.push((q.to_string(), a.to_string()));
                messungen.push(m);
                Ok(())
            },
        ));
        assert_eq!(res, Err(GeminiEnde::Ausweichen));
        assert_eq!(*sperre(&ausgefuehrt), ["brett_lege"]);
        let st = lern_core::bretter::lesen(&vault, &brett.id).unwrap();
        assert_eq!(st.elemente.len(), 1, "whiteboard tile written exactly once");
        assert_eq!(
            st.elemente[0].element["zeilen"][0]["rechts"].as_str(),
            Some(r"$h \cdot f$")
        );
        assert_eq!(*sperre(&output.gespielt), [0.5, -0.5]);
        // Once on Live::Unterbrochen, once on Stiller drop when the loop exits.
        assert!(*sperre(&output.gestillt) >= 2);
        assert_eq!(
            runden,
            [(
                "Leg ein Whiteboard an.".into(),
                "Ich habe es angelegt.".into()
            )]
        );
        assert!(meldungen.contains(&Meldung::Nichts));
        // TE5: the turn is measured like the others: tools, what the model read, first word.
        assert_eq!(messungen.len(), 1);
        let m = &messungen[0];
        assert!(m.zeiten);
        assert_eq!(m.gemeldet.as_deref(), Some(GEMINI_LIVE_MODELL));
        assert_eq!(m.werkzeug_runden, 2);
        assert!(m.aufrufe.iter().all(|a| a.werkzeug == "brett_lege"));
        assert_eq!(m.runden.len(), 1);
        assert_eq!(
            (m.runden[0].kontext_tokens, m.runden[0].aus_tokens),
            (52_000, 90)
        );
        assert!(m.erstes_wort_ms.is_some());
    }

    #[test]
    fn limit_reached_mid_conversation_falls_back_with_ansage() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();
        let mut receiver = FakeLeser {
            events: VecDeque::from([Err(TutorFehler::Ki(KiFehler::StimmeGrenze {
                anbieter: lern_core::ki::ANBIETER_GEMINI_LIVE.into(),
                ausgegeben: 10.0,
                grenze: 10.0,
            }))]),
        };
        let mut sender = FakeSchreiber {
            ton_samples: Arc::default(),
            ton_spitze: Arc::default(),
            ausgefuehrt: Arc::default(),
            beantwortet: std::collections::HashSet::new(),
        };
        let output = Arc::new(FakeAusgabe::default());
        let mic = Box::new(FakeMic {
            chunks: VecDeque::new(),
            fertig: None,
            nach_stimme: None,
        });
        let ende = Arc::new(AtomicBool::new(false));
        let mut meldungen = Vec::new();
        let mut lokal_gestartet = false;
        let vault_neu = vault.clone();
        let skills_neu = skills.clone();
        let ende_lauf = Arc::clone(&ende);

        warte_auf(fuehre_gemini_aus(
            ende,
            Arc::default(),
            true,
            async move {
                gemini_loop(
                    mic,
                    output,
                    &mut sender,
                    &mut receiver,
                    tools,
                    move |zeit| TutorKasten::neu(vault_neu.clone(), &skills_neu, zeit),
                    &ende_lauf,
                    &Regeln::default(),
                    || true,
                    |_| {},
                    |_, _, _, _, _| Ok(()),
                )
                .await
            },
            |_| {
                lokal_gestartet = true;
                async { Ok(()) }
            },
            |m| meldungen.push(m),
        ));
        assert!(lokal_gestartet);
        assert_eq!(
            meldungen,
            [Meldung::Hinweis {
                text: Gespraechsweg::Lokal.ansage().into()
            }]
        );
    }

    /// Gemini answers once, then the stream stays open without anything new.
    struct EinmalLeser(VecDeque<Live>);

    impl GeminiLeser for EinmalLeser {
        // Takes the event only when polled, so a `select!` that drops this future for a mic tick
        // loses nothing, like the real stream.
        fn naechstes(&mut self) -> LiveFuture<'_, Result<Option<Live>, TutorFehler>> {
            Box::pin(async move {
                match self.0.pop_front() {
                    Some(l) => Ok(Some(l)),
                    None => std::future::pending().await,
                }
            })
        }
    }

    /// Plays a second of Gemini's voice while the microphone hears it back loud and runs until
    /// the microphone has given all `echo`; returns the loudest sample sent to Google.
    fn echo_lauf(regeln: &Regeln, echo: f32) -> f32 {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();
        let mut receiver = EinmalLeser(VecDeque::from([
            Live::Ton([0x00, 0x40].repeat(LIVE_AUS_RATE as usize)),
            Live::Gesagt("Ich zeige dir eine Matrix.".into()),
        ]));
        let ton_spitze = Arc::new(Mutex::new(0.0));
        let mut sender = FakeSchreiber {
            ton_samples: Arc::default(),
            ton_spitze: Arc::clone(&ton_spitze),
            ausgefuehrt: Arc::default(),
            beantwortet: std::collections::HashSet::new(),
        };
        let ende = Arc::new(AtomicBool::new(false));
        let ausgabe = Arc::new(FakeAusgabe::default());
        let mic = Box::new(FakeMic {
            chunks: VecDeque::from(vec![vec![echo; 640]; 10]),
            fertig: Some(Arc::clone(&ende)),
            nach_stimme: Some(Arc::clone(&ausgabe)),
        });
        let mut fragen = 0;
        let mut antworten = Vec::new();
        let vault_neu = vault.clone();
        let res = warte_auf(gemini_loop(
            mic,
            ausgabe as Arc<dyn Ausgabe>,
            &mut sender,
            &mut receiver,
            tools,
            move |zeit| TutorKasten::neu(vault_neu.clone(), &skills, zeit),
            &ende,
            regeln,
            || true,
            |_| {},
            |frage, antwort, _, _, _| {
                if !frage.is_empty() {
                    fragen += 1;
                }
                antworten.push(antwort.to_string());
                Ok(())
            },
        ));
        assert_eq!(res, Ok(()));
        // No question from what Gemini heard of itself; the in-flight answer is flushed on exit.
        assert_eq!(fragen, 0);
        assert_eq!(antworten, vec!["Ich zeige dir eine Matrix."]);
        let spitze = *sperre(&ton_spitze);
        spitze
    }

    #[test]
    fn echo_of_its_own_voice_never_reaches_gemini_while_it_speaks() {
        // Interrupting off: even a loud echo stays home.
        let aus = Regeln {
            unterbrechen_erlaubt: false,
            ..Regeln::default()
        };
        assert_eq!(echo_lauf(&aus, 0.5), 0.0);
        // Interrupting on: an echo below the level of the setting stays home, too.
        assert_eq!(echo_lauf(&Regeln::default(), 0.05), 0.0);
        // A loud voice into the answer still gets through.
        assert!(echo_lauf(&Regeln::default(), 0.5) > 0.0);
    }

    /// #2255: what Google transcribes of its own voice while it is still audible is no question,
    /// as in the chain (`Ohr::bestaetige`); a word of his own still starts his turn.
    #[test]
    fn its_own_words_heard_back_while_it_speaks_start_no_turn() {
        let ton = || Live::Ton([0x00, 0x40].repeat(LIVE_AUS_RATE as usize));
        let warte = || Live::Gehoert(" Warte, wieso?".into());
        let (beginnt, fragen) = beginnt_nach([
            ton(),
            Live::Gesagt("Ich zeige dir eine Matrix.".into()),
            Live::Gehoert("Eine Matrix.".into()),
            warte(),
        ]);
        assert_eq!(beginnt, [" Warte, wieso?"]);
        assert!(fragen.iter().all(|f| !f.contains("Matrix")), "{fragen:?}");
        assert!(fragen.iter().any(|f| f == " Warte, wieso?"), "{fragen:?}");
        // After his question, while its answer is under way.
        let (beginnt, _) = beginnt_nach([
            Live::Gehoert("Was ist Spin?".into()),
            ton(),
            Live::Gesagt("Eigendrehimpuls.".into()),
            Live::Gehoert("Eigendrehimpuls.".into()),
            warte(),
        ]);
        assert_eq!(beginnt, ["Was ist Spin?", " Warte, wieso?"]);
        // A word streamed in two deltas.
        let (beginnt, _) = beginnt_nach([
            ton(),
            Live::Gesagt("Eigen".into()),
            Live::Gesagt("drehimpuls.".into()),
            Live::Gehoert("Eigendrehimpuls.".into()),
            warte(),
        ]);
        assert_eq!(beginnt, [" Warte, wieso?"]);
        // Its words before the first voice packet.
        let (beginnt, _) = beginnt_nach([
            Live::Gesagt("Eine Matrix.".into()),
            ton(),
            Live::Gehoert("Eine Matrix.".into()),
            warte(),
        ]);
        assert_eq!(beginnt, [" Warte, wieso?"]);
    }

    /// Runs the loop over `items`; gives the texts that began a turn and the questions answered.
    fn beginnt_nach<const N: usize>(items: [Live; N]) -> (Vec<String>, Vec<String>) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();
        let mut receiver = EinmalLeser(VecDeque::from(items));
        let mut sender = FakeSchreiber {
            ton_samples: Arc::default(),
            ton_spitze: Arc::default(),
            ausgefuehrt: Arc::default(),
            beantwortet: std::collections::HashSet::new(),
        };
        let ende = Arc::new(AtomicBool::new(false));
        let mic = Box::new(FakeMic {
            chunks: VecDeque::from(vec![vec![0.0; 640]; 10]),
            fertig: Some(Arc::clone(&ende)),
            nach_stimme: None,
        });
        let mut meldungen = Vec::new();
        let mut fragen = Vec::new();
        let vault_neu = vault.clone();
        let res = warte_auf(gemini_loop(
            mic,
            Arc::new(FakeAusgabe::default()) as Arc<dyn Ausgabe>,
            &mut sender,
            &mut receiver,
            tools,
            move |zeit| TutorKasten::neu(vault_neu.clone(), &skills, zeit),
            &ende,
            &Regeln::default(),
            || true,
            |m| meldungen.push(m),
            |frage, _, _, _, _| {
                fragen.push(frage.to_string());
                Ok(())
            },
        ));
        assert_eq!(res, Ok(()));
        let beginnt: Vec<_> = meldungen
            .iter()
            .filter_map(|m| match m {
                Meldung::Beginnt { text, .. } => Some(text.clone()),
                _ => None,
            })
            .collect();
        (beginnt, fragen)
    }

    fn sinus_pcm16(anzahl: usize) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(anzahl * 2);
        for i in 0..anzahl {
            let s = ((i as f32 * 0.05).sin() * 16_000.0) as i16;
            bytes.extend_from_slice(&s.to_le_bytes());
        }
        bytes
    }

    struct HalteLeser {
        events: VecDeque<Result<Option<Live>, TutorFehler>>,
        fertig: Option<tokio::sync::oneshot::Sender<()>>,
        weiter: Arc<tokio::sync::Notify>,
    }

    impl GeminiLeser for HalteLeser {
        fn naechstes(&mut self) -> LiveFuture<'_, Result<Option<Live>, TutorFehler>> {
            Box::pin(async move {
                if let Some(ev) = self.events.pop_front() {
                    return ev;
                }
                if let Some(tx) = self.fertig.take() {
                    let _ = tx.send(());
                }
                self.weiter.notified().await;
                Ok(None)
            })
        }
    }

    fn fuehre_mit_ausgabe(
        events: Vec<Result<Option<Live>, TutorFehler>>,
        ausgabe: Arc<crate::lautsprecher::TestAusgabe>,
        nach_fertig: impl FnOnce(&crate::lautsprecher::TestAusgabe) + Send + 'static,
    ) -> Vec<Meldung> {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let weiter = Arc::new(tokio::sync::Notify::new());
        let mut receiver = HalteLeser {
            events: VecDeque::from(events),
            fertig: Some(tx),
            weiter: Arc::clone(&weiter),
        };
        let mut sender = FakeSchreiber {
            ton_samples: Arc::default(),
            ton_spitze: Arc::default(),
            ausgefuehrt: Arc::default(),
            beantwortet: std::collections::HashSet::new(),
        };
        let mic = Box::new(FakeMic {
            chunks: VecDeque::new(),
            fertig: None,
            nach_stimme: None,
        });
        let ende = Arc::new(AtomicBool::new(false));
        let ausgabe_klon = Arc::clone(&ausgabe);
        let meldungen: Arc<Mutex<Vec<Meldung>>> = Arc::default();
        let meldungen_loop = Arc::clone(&meldungen);

        let ergebnis = warte_auf(async move {
            let spieler = tauri::async_runtime::spawn_blocking(move || {
                let _ = rx.blocking_recv();
                nach_fertig(&ausgabe_klon);
                weiter.notify_one();
            });
            let r = gemini_loop(
                mic,
                ausgabe as Arc<dyn Ausgabe>,
                &mut sender,
                &mut receiver,
                tools,
                move |zeit| TutorKasten::neu(vault.clone(), &skills, zeit),
                &ende,
                &Regeln::default(),
                || true,
                move |m| sperre(&meldungen_loop).push(m),
                |_, _, _, _, _| Ok(()),
            )
            .await;
            spieler.await.unwrap();
            r
        });
        assert_eq!(ergebnis, Err(GeminiEnde::Ausweichen));
        let erg = sperre(&meldungen).clone();
        erg
    }

    #[test]
    fn gemini_live_short_turn_plays_after_fertig_and_tempo_changes_mid_sentence() {
        // Turn shorter than the 180 ms jitter pre-buffer must start once Live::Fertig arrives.
        let kurz = Arc::new(crate::lautsprecher::TestAusgabe::neu(24_000, 1.0));
        assert_eq!(
            kurz.spiele_frames(240),
            vec![0.0; 240],
            "still waiting on pre-buffer before audio"
        );
        fuehre_mit_ausgabe(
            vec![
                Ok(Some(Live::Ton(sinus_pcm16(2_400)))),
                Ok(Some(Live::Fertig)),
            ],
            Arc::clone(&kurz),
            |aus| {
                let mut spitze = 0.0f32;
                let mut gesamt = 0usize;
                while aus.uebrig() > 0 || aus.spielt() {
                    let buf = aus.spiele_frames(240);
                    for s in &buf {
                        spitze = spitze.max(s.abs());
                    }
                    gesamt += buf.len();
                    assert!(gesamt < 10_000);
                }
                assert!(
                    spitze > 0.2,
                    "short turn must flush and play cleanly after Fertig: {spitze}"
                );
            },
        );

        // Switching tempo mid-sentence while Gemini audio is queued must speed up at once.
        let lang = Arc::new(crate::lautsprecher::TestAusgabe::neu(24_000, 1.0));
        fuehre_mit_ausgabe(
            vec![
                Ok(Some(Live::Ton(sinus_pcm16(12_000)))),
                Ok(Some(Live::Ton(sinus_pcm16(12_000)))),
                Ok(Some(Live::Fertig)),
            ],
            Arc::clone(&lang),
            |aus| {
                for _ in 0..25 {
                    aus.spiele_frames(240);
                }
                assert_eq!(aus.uebrig(), 18_000);
                aus.setze_tempo(2.0);
                let mut gesamt = 0usize;
                let mut spitze = 0.0f32;
                while aus.uebrig() > 0 || aus.spielt() {
                    let buf = aus.spiele_frames(240);
                    for s in &buf {
                        spitze = spitze.max(s.abs());
                    }
                    gesamt += buf.len();
                    assert!(gesamt < 30_000);
                }
                assert!(
                    (7_500..=10_500).contains(&gesamt),
                    "expected ~9_000 remaining frames at 2x, got {gesamt}"
                );
                assert!(spitze > 0.2, "audio turned silent: {spitze}");
            },
        );
    }

    #[test]
    fn gemini_live_reports_input_speaking_and_audio_end_distinctly() {
        let ausgabe = Arc::new(crate::lautsprecher::TestAusgabe::neu(24_000, 1.0));
        let meldungen = fuehre_mit_ausgabe(
            vec![
                Ok(Some(Live::Gehoert("Was ist".into()))),
                Ok(Some(Live::Gehoert(" Spin?".into()))),
                Ok(Some(Live::Ton(sinus_pcm16(2_400)))),
                Ok(Some(Live::Gesagt("Eigendrehimpuls.".into()))),
                Ok(Some(Live::Fertig)),
            ],
            Arc::clone(&ausgabe),
            |aus| {
                // Audio is still queued right after Live::Fertig; drain it and wait one tick.
                assert!(aus.uebrig() > 0);
                while aus.uebrig() > 0 {
                    aus.spiele_frames(240);
                }
                std::thread::sleep(Duration::from_millis(80));
            },
        );
        assert_eq!(
            meldungen,
            vec![
                Meldung::Beginnt {
                    ausloeser: "gemini".into(),
                    text: "Was ist".into(),
                    pegel_db: 0,
                },
                Meldung::Teil {
                    text: "Was ist".into(),
                },
                Meldung::Teil {
                    text: "Was ist Spin?".into(),
                },
                Meldung::Spricht { text: None },
                Meldung::Spricht {
                    text: Some("Eigendrehimpuls.".into()),
                },
                Meldung::Nichts,
            ]
        );
    }

    #[test]
    fn odd_pcm_chunk_boundaries_and_resampling_stay_continuous_and_reset_on_interrupt() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();

        // 4 samples at 24 kHz -> 8 bytes, split at odd byte boundaries (1, 2, 3, 2) onto 48 kHz.
        let roh: Vec<u8> = [0i16, 16_384, -16_384, 8_192]
            .into_iter()
            .flat_map(i16::to_le_bytes)
            .collect();
        let mut erwartung = PcmUmrechner::neu(LIVE_AUS_RATE, 48_000);
        let mut soll = erwartung.verarbeite(&roh);
        soll.extend(erwartung.beende());

        // Second turn after an interrupt with a dangling odd byte must not leak that byte.
        let nach_unterbruch: Vec<u8> = [16_384i16, -16_384]
            .into_iter()
            .flat_map(i16::to_le_bytes)
            .collect();
        let mut erwartung2 = PcmUmrechner::neu(LIVE_AUS_RATE, 48_000);
        let mut soll2 = erwartung2.verarbeite(&nach_unterbruch);
        soll2.extend(erwartung2.beende());

        let mut receiver = FakeLeser {
            events: VecDeque::from([
                Ok(Some(Live::Ton(roh[..1].to_vec()))),
                Ok(Some(Live::Ton(roh[1..3].to_vec()))),
                Ok(Some(Live::Ton(roh[3..6].to_vec()))),
                Ok(Some(Live::Ton(roh[6..].to_vec()))),
                Ok(Some(Live::Fertig)),
                // Dangling single byte discarded on interrupt.
                Ok(Some(Live::Ton(vec![0x7f]))),
                Ok(Some(Live::Unterbrochen)),
                Ok(Some(Live::Ton(nach_unterbruch[..3].to_vec()))),
                Ok(Some(Live::Ton(nach_unterbruch[3..].to_vec()))),
                Ok(Some(Live::Fertig)),
                Ok(None),
            ]),
        };
        let mut sender = FakeSchreiber {
            ton_samples: Arc::default(),
            ton_spitze: Arc::default(),
            ausgefuehrt: Arc::default(),
            beantwortet: std::collections::HashSet::new(),
        };
        let output = Arc::new(FakeAusgabe {
            aus_rate: 48_000,
            ..Default::default()
        });
        let mic = Box::new(FakeMic {
            chunks: VecDeque::new(),
            fertig: None,
            nach_stimme: None,
        });
        let ende = Arc::new(AtomicBool::new(false));
        let vault_neu = vault.clone();
        let skills_neu = skills.clone();
        let res = warte_auf(gemini_loop(
            mic,
            Arc::clone(&output) as Arc<dyn Ausgabe>,
            &mut sender,
            &mut receiver,
            tools,
            move |zeit| TutorKasten::neu(vault_neu.clone(), &skills_neu, zeit),
            &ende,
            &Regeln::default(),
            || true,
            |_| {},
            |_, _, _, _, _| Ok(()),
        ));
        assert_eq!(res, Err(GeminiEnde::Ausweichen));

        let mut gesamt_soll = soll;
        gesamt_soll.extend(soll2);
        let gespielt = sperre(&output.gespielt).clone();
        assert_eq!(gespielt.len(), gesamt_soll.len());
        for (ist, erwartet) in gespielt.iter().zip(&gesamt_soll) {
            assert!(
                (ist - erwartet).abs() < 1e-6,
                "sample mismatch: got {ist}, expected {erwartet}"
            );
        }
    }

    #[test]
    fn kachel_auftrag_tool_call_triggers_runde_fertig_with_pending_build() {
        use lern_core::dialog::Werkzeugkasten;
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let jetzt = Local::now().fixed_offset();
        let brett = lern_core::bretter::anlegen(&vault, "Wellen", None, None, None).unwrap();
        let skills = skills::waehle(skills::FREI);
        let mut vorbereiter = TutorKasten::neu(vault.clone(), &skills, jetzt).unwrap();
        let lege = vorbereiter.ausfuehren(&WerkzeugAufruf {
            id: "setup-1".into(),
            name: "brett_lege".into(),
            eingabe: serde_json::json!({
                "brett": brett.id,
                "elemente": [{"art": "text", "text": "Gruppe"}],
            }),
        });
        assert!(!lege.fehler, "{}", lege.text);
        let st = lern_core::bretter::lesen(&vault, &brett.id).unwrap();
        let kachel_id = st.elemente[0].element["id"].as_str().unwrap().to_string();

        let tools = TutorKasten::neu(vault.clone(), &skills, jetzt).unwrap();
        let raw_call = format!(
            r#"{{"toolCall":{{"functionCalls":[{{"id":"ka-1","name":"kachel_auftrag","args":{{"brett":"{}","kachel":"{}","was":"Die Gruppe als Skizze"}}}}]}}}}"#,
            brett.id, kachel_id
        );
        let parsed = lern_ki_http::live_aus(&raw_call).unwrap();
        let Live::Werkzeuge(calls) = &parsed[0] else {
            panic!("expected tool calls");
        };
        let mut receiver = FakeLeser {
            events: VecDeque::from([
                Ok(Some(Live::Werkzeuge(calls.clone()))),
                Ok(Some(Live::Fertig)),
                Ok(None),
            ]),
        };
        let ausgefuehrt = Arc::new(Mutex::new(Vec::new()));
        let mut sender = FakeSchreiber {
            ton_samples: Arc::default(),
            ton_spitze: Arc::default(),
            ausgefuehrt: Arc::clone(&ausgefuehrt),
            beantwortet: std::collections::HashSet::new(),
        };
        let output = Arc::new(FakeAusgabe::default());
        let mic = Box::new(FakeMic {
            chunks: VecDeque::new(),
            fertig: None,
            nach_stimme: None,
        });
        let ende = Arc::new(AtomicBool::new(false));
        let mut angestossen = Vec::new();
        let vault_neu = vault.clone();
        let vault_pruef = vault.clone();
        let brett_id = brett.id.clone();
        let skills_neu = skills.clone();
        let res = warte_auf(gemini_loop(
            mic,
            output,
            &mut sender,
            &mut receiver,
            tools,
            move |zeit| TutorKasten::neu(vault_neu.clone(), &skills_neu, zeit),
            &ende,
            &Regeln::default(),
            || true,
            |_| {},
            |_, _, _, _, _| {
                if let Some(b) =
                    aktuelles_brett(&vault_pruef, Some(&brett_id), Local::now().fixed_offset())
                {
                    let offen = lern_core::bretter::bau::naechster(
                        &vault_pruef,
                        &b,
                        Local::now().fixed_offset(),
                    )
                    .unwrap()
                    .is_some();
                    angestossen.push((b, offen));
                }
                Ok(())
            },
        ));
        assert_eq!(res, Err(GeminiEnde::Ausweichen));
        assert_eq!(*sperre(&ausgefuehrt), ["kachel_auftrag"]);
        assert_eq!(angestossen, vec![(brett.id, true)]);
    }

    #[test]
    fn gemini_loop_forwards_camera_jpeg_to_sender() {
        struct BildSchreiber {
            bilder: Arc<Mutex<Vec<Vec<u8>>>>,
            fertig: Arc<tokio::sync::Notify>,
        }
        impl GeminiSchreiber for BildSchreiber {
            fn sende_ton<'a>(
                &'a mut self,
                _pcm: &'a [f32],
            ) -> LiveFuture<'a, Result<(), HttpFehler>> {
                Box::pin(async { Ok(()) })
            }
            fn sende_bild<'a>(
                &'a mut self,
                jpeg: &'a [u8],
            ) -> LiveFuture<'a, Result<(), HttpFehler>> {
                sperre(&self.bilder).push(jpeg.to_vec());
                self.fertig.notify_one();
                Box::pin(async { Ok(()) })
            }
            fn antworte<'a>(
                &'a mut self,
                kasten: TutorKasten,
                _aufrufe: &'a [WerkzeugAufruf],
            ) -> LiveFuture<'a, Result<TutorKasten, HttpFehler>> {
                Box::pin(async move { Ok(kasten) })
            }
        }
        struct WarteLeser(Arc<tokio::sync::Notify>);
        impl GeminiLeser for WarteLeser {
            fn naechstes(&mut self) -> LiveFuture<'_, Result<Option<Live>, TutorFehler>> {
                let fertig = Arc::clone(&self.0);
                Box::pin(async move {
                    fertig.notified().await;
                    Ok(None)
                })
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();
        let (bild_tx, bild_rx) = tokio::sync::mpsc::channel(2);
        let erhofftes = b"\xff\xd8\xff\xe0whiteboard".to_vec();
        bild_tx.try_send(erhofftes.clone()).unwrap();
        drop(bild_tx);

        let fertig = Arc::new(tokio::sync::Notify::new());
        let bilder = Arc::new(Mutex::new(Vec::new()));
        let mut sender = BildSchreiber {
            bilder: Arc::clone(&bilder),
            fertig: Arc::clone(&fertig),
        };
        let mut receiver = WarteLeser(fertig);
        let output = Arc::new(FakeAusgabe::default());
        let mic = Box::new(FakeMic {
            chunks: VecDeque::new(),
            fertig: None,
            nach_stimme: None,
        });
        let ende = Arc::new(AtomicBool::new(false));
        let vault_neu = vault;
        let skills_neu = skills;
        let _ = warte_auf(gemini_loop_mit_bild(
            mic,
            output,
            &mut sender,
            &mut receiver,
            tools,
            move |zeit| TutorKasten::neu(vault_neu.clone(), &skills_neu, zeit),
            &ende,
            &Regeln::default(),
            || true,
            |_| {},
            |_, _, _, _, _| Ok(()),
            Some(bild_rx),
        ));
        assert_eq!(*sperre(&bilder), vec![erhofftes]);
    }

    #[test]
    fn tool_call_cancellation_drops_cancelled_calls_and_preserves_other_events() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();

        let pre_drop = WerkzeugAufruf {
            id: "c-pre".into(),
            name: "wo_bin_ich".into(),
            eingabe: serde_json::json!({}),
        };
        let keep = WerkzeugAufruf {
            id: "c-keep".into(),
            name: "wo_bin_ich".into(),
            eingabe: serde_json::json!({}),
        };
        let mid_drop = WerkzeugAufruf {
            id: "c-mid".into(),
            name: "wo_bin_ich".into(),
            eingabe: serde_json::json!({}),
        };

        let gestartet = Arc::new(tokio::sync::Notify::new());
        let abgebrochen_signal = Arc::new(tokio::sync::Notify::new());
        let geteilt_abgebrochen = Arc::new(Mutex::new(std::collections::HashSet::<String>::new()));

        struct AbbruchSchreiber {
            gesendet: Arc<Mutex<Vec<String>>>,
            gestartet: Arc<tokio::sync::Notify>,
            abgebrochen_signal: Arc<tokio::sync::Notify>,
            abgebrochen: Arc<Mutex<std::collections::HashSet<String>>>,
        }
        impl GeminiSchreiber for AbbruchSchreiber {
            fn sende_ton<'a>(&'a mut self, _: &'a [f32]) -> LiveFuture<'a, Result<(), HttpFehler>> {
                Box::pin(async { Ok(()) })
            }
            fn verwerfe(&mut self, ids: &[String]) {
                sperre(&self.abgebrochen).extend(ids.iter().cloned());
            }
            fn antworte<'a>(
                &'a mut self,
                kasten: TutorKasten,
                aufrufe: &'a [WerkzeugAufruf],
            ) -> LiveFuture<'a, Result<TutorKasten, HttpFehler>> {
                let ids: Vec<String> = aufrufe.iter().map(|a| a.id.clone()).collect();
                let gesendet = Arc::clone(&self.gesendet);
                let gestartet = Arc::clone(&self.gestartet);
                let signal = Arc::clone(&self.abgebrochen_signal);
                let abgebrochen = Arc::clone(&self.abgebrochen);
                Box::pin(async move {
                    if ids.iter().any(|id| id == "c-mid") {
                        gestartet.notify_one();
                        signal.notified().await;
                    }
                    let verworfen = sperre(&abgebrochen).clone();
                    let offen: Vec<String> = ids
                        .into_iter()
                        .filter(|id| !verworfen.contains(id))
                        .collect();
                    sperre(&gesendet).extend(offen);
                    Ok(kasten)
                })
            }
        }

        struct BargeInLeser {
            events: VecDeque<Result<Option<Live>, TutorFehler>>,
            warte_vor_mid: Option<Arc<tokio::sync::Notify>>,
            abgebrochen: Arc<Mutex<std::collections::HashSet<String>>>,
            abgebrochen_signal: Arc<tokio::sync::Notify>,
        }
        impl GeminiLeser for BargeInLeser {
            fn naechstes(&mut self) -> LiveFuture<'_, Result<Option<Live>, TutorFehler>> {
                Box::pin(async move {
                    if matches!(
                        self.events.front(),
                        Some(Ok(Some(Live::WerkzeugeAbgebrochen(ids)))) if ids.iter().any(|id| id == "c-mid")
                    ) {
                        if let Some(warte) = self.warte_vor_mid.take() {
                            warte.notified().await;
                        }
                        sperre(&self.abgebrochen).insert("c-mid".into());
                        self.abgebrochen_signal.notify_one();
                    }
                    self.events.pop_front().unwrap_or(Ok(None))
                })
            }
        }

        let gesendet = Arc::new(Mutex::new(Vec::new()));
        let mut sender = AbbruchSchreiber {
            gesendet: Arc::clone(&gesendet),
            gestartet: Arc::clone(&gestartet),
            abgebrochen_signal: Arc::clone(&abgebrochen_signal),
            abgebrochen: Arc::clone(&geteilt_abgebrochen),
        };
        let mut receiver = BargeInLeser {
            events: VecDeque::from([
                Ok(Some(Live::WerkzeugeAbgebrochen(vec!["c-pre".into()]))),
                // Fully cancelled batch must not invoke antworte.
                Ok(Some(Live::Werkzeuge(vec![pre_drop.clone()]))),
                // Partially cancelled batch runs only c-keep.
                Ok(Some(Live::Werkzeuge(vec![pre_drop, keep]))),
                // In-flight barge-in cancels c-mid while antworte awaits and preserves Gesagt.
                Ok(Some(Live::Werkzeuge(vec![mid_drop]))),
                Ok(Some(Live::WerkzeugeAbgebrochen(vec!["c-mid".into()]))),
                Ok(Some(Live::Gesagt("Neu nach Barge-In.".into()))),
                Ok(Some(Live::Fertig)),
                Ok(None),
            ]),
            warte_vor_mid: Some(gestartet),
            abgebrochen: geteilt_abgebrochen,
            abgebrochen_signal,
        };
        let output = Arc::new(FakeAusgabe::default());
        let mic = Box::new(FakeMic {
            chunks: VecDeque::new(),
            fertig: None,
            nach_stimme: None,
        });
        let ende = Arc::new(AtomicBool::new(false));
        let mut antworten = Vec::new();
        let vault_neu = vault;
        let skills_neu = skills;
        let res = warte_auf(gemini_loop(
            mic,
            output,
            &mut sender,
            &mut receiver,
            tools,
            move |zeit| TutorKasten::neu(vault_neu.clone(), &skills_neu, zeit),
            &ende,
            &Regeln::default(),
            || true,
            |_| {},
            |_, a, _, _, _| {
                antworten.push(a.to_string());
                Ok(())
            },
        ));
        assert_eq!(res, Err(GeminiEnde::Ausweichen));
        assert_eq!(*sperre(&gesendet), vec!["c-keep"]);
        assert!(
            antworten.iter().any(|a| a == "Neu nach Barge-In."),
            "{antworten:?}"
        );
    }

    #[test]
    fn live_context_and_tools_for_active_exercise_sheet_skip_begleit_and_block_pdf_stage() {
        use lern_core::dialog::Werkzeugkasten;
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = Local::now().fixed_offset();

        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("Optik")).unwrap();
        std::fs::write(drive.path().join("Optik/Blatt1.pdf"), b"%PDF-1.4\n").unwrap();
        std::fs::write(drive.path().join("Optik/Geheim.pdf"), b"%PDF-1.4\n").unwrap();
        let vid = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        lern_core::dateien::schalter_setzen(
            &v,
            vid,
            "Optik",
            lern_core::dateien::Schalter::Cortex,
            true,
        )
        .unwrap();
        lern_core::dateien::einlesen(&v, vid).unwrap();

        let fach =
            lern_core::objekte::create(&v, lern_core::objekte::Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap();
        let pruefung = lern_core::objekte::create(
            &v,
            lern_core::objekte::Typ::Pruefung,
            "Übungsblatt 1",
            Some(fach_id),
        )
        .unwrap();
        let mut p_doc = lern_core::frontmatter::read(&pruefung.path).unwrap();
        p_doc.set("art", "uebung");
        p_doc.set("link", "Blatt1.pdf");
        lern_core::frontmatter::write(&pruefung.path, &p_doc).unwrap();

        let geheim = lern_core::objekte::create(
            &v,
            lern_core::objekte::Typ::Pruefung,
            "Geheimklausur",
            Some(fach_id),
        )
        .unwrap();
        let mut g_doc = lern_core::frontmatter::read(&geheim.path).unwrap();
        g_doc.set("art", "pruefung");
        g_doc.set("unberuehrt", true);
        g_doc.set("link", "Geheim.pdf");
        lern_core::frontmatter::write(&geheim.path, &g_doc).unwrap();

        let brett =
            lern_core::bretter::anlegen(&v, "Optik Brett", Some(&fach_id.to_string()), None, None)
                .unwrap();

        let view = lern_core::buehne::Zustand {
            ansicht: "tutor-seite".into(),
            brett: Some(lern_core::buehne::BrettSicht {
                id: brett.id.clone(),
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            pdf: Some(lern_core::buehne::PdfStelle {
                datei: "Optik/Blatt1.pdf".into(),
                seite: 2,
                markierung: Some(lern_core::buehne::Markierung {
                    text: Some("Snelliussches Gesetz".into()),
                    bereich: None,
                    gefunden: Some(true),
                }),
            }),
            ..Default::default()
        };
        let (text, _) = live_kontext_mit_didaktik(&v, view.clone(), None, &[], jetzt);
        assert!(text.contains("Offenes Fach: Optik"), "{text}");
        assert!(text.contains("Offenes Blatt: Übungsblatt 1"), "{text}");
        assert!(text.contains("Offene Datei: Optik/Blatt1.pdf"), "{text}");
        assert!(
            !text.contains("Begleit-Modus:"),
            "exercise sheet must not enter Begleit-Modus: {text}"
        );
        let skills = skills::waehle(skills::FREI);
        let kasten = live_werkzeuge_aus_view(&v, &skills, view, None, jetzt).unwrap();
        assert!(
            !kasten.werkzeuge().iter().any(|w| w.name == "zeige_pdf"),
            "zeige_pdf must stay blocked on active exercise board"
        );

        // Held-back exam PDF must never leak into blatt, datei, or begleit.
        let view_geheim = lern_core::buehne::Zustand {
            ansicht: "tutor-seite".into(),
            brett: Some(lern_core::buehne::BrettSicht {
                id: brett.id,
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            pdf: Some(lern_core::buehne::PdfStelle {
                datei: "Optik/Geheim.pdf".into(),
                seite: 1,
                markierung: None,
            }),
            ..Default::default()
        };
        let (text_geheim, _) = live_kontext_mit_didaktik(&v, view_geheim, None, &[], jetzt);
        assert!(!text_geheim.contains("Geheimklausur"), "{text_geheim}");
        assert!(!text_geheim.contains("Geheim.pdf"), "{text_geheim}");
    }

    #[test]
    fn live_context_and_tools_for_free_begleit_board_enable_begleit_and_allow_open_pdf() {
        use lern_core::dialog::Werkzeugkasten;
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = Local::now().fixed_offset();

        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("Optik")).unwrap();
        std::fs::write(drive.path().join("Optik/Skript.pdf"), b"%PDF-1.4\n").unwrap();
        std::fs::write(drive.path().join("Optik/Anderes.pdf"), b"%PDF-1.4\n").unwrap();
        let vid = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        lern_core::dateien::schalter_setzen(
            &v,
            vid,
            "Optik",
            lern_core::dateien::Schalter::Cortex,
            true,
        )
        .unwrap();
        lern_core::dateien::einlesen(&v, vid).unwrap();
        let skript_id = lern_core::dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "Optik/Skript.pdf")
            .unwrap()
            .kennung
            .to_string();

        let brett =
            lern_core::bretter::begleit::begleit_brett_fuer_datei(&v, &skript_id, jetzt).unwrap();
        let view = lern_core::buehne::Zustand {
            ansicht: "tutor-seite".into(),
            brett: Some(lern_core::buehne::BrettSicht {
                id: brett.id.clone(),
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            pdf: Some(lern_core::buehne::PdfStelle {
                datei: "Optik/Skript.pdf".into(),
                seite: 2,
                markierung: Some(lern_core::buehne::Markierung {
                    text: Some("Snelliussches Gesetz".into()),
                    bereich: None,
                    gefunden: Some(true),
                }),
            }),
            ..Default::default()
        };
        let (text, _) = live_kontext_mit_didaktik(&v, view.clone(), None, &[], jetzt);
        assert!(text.contains("Offene Datei: Optik/Skript.pdf"), "{text}");
        assert!(
            text.contains("Begleit-Modus: neben dem Brett liegt Optik/Skript.pdf")
                && text.contains("Seite 2")
                && text.contains("Snelliussches Gesetz"),
            "{text}"
        );

        let skills = skills::waehle(skills::FREI);
        let mut kasten = live_werkzeuge_aus_view(&v, &skills, view, None, jetzt).unwrap();
        assert!(
            kasten.werkzeuge().iter().any(|w| w.name == "zeige_pdf"),
            "zeige_pdf must stay available on a free Begleit-Board"
        );
        let ok_res = kasten.ausfuehren(&WerkzeugAufruf {
            id: "b1".into(),
            name: "zeige_pdf".into(),
            eingabe: serde_json::json!({"quelle": "Optik/Skript.pdf", "seite": 2}),
        });
        assert!(
            !ok_res.fehler,
            "zeige_pdf for the open Begleit file must succeed: {}",
            ok_res.text
        );
        let anderes_res = kasten.ausfuehren(&WerkzeugAufruf {
            id: "b2".into(),
            name: "zeige_pdf".into(),
            eingabe: serde_json::json!({"quelle": "Optik/Anderes.pdf", "seite": 1}),
        });
        assert!(
            anderes_res.fehler,
            "Begleit::pruefe must block switching to a different PDF"
        );
        let lektion_res = kasten.ausfuehren(&WerkzeugAufruf {
            id: "b3".into(),
            name: "lektion_starten".into(),
            eingabe: serde_json::json!({"thema": "Optik"}),
        });
        assert!(
            lektion_res.fehler,
            "Begleit::pruefe must block lektion_starten beside an open file"
        );

        // In Explorer view ("dateien"), a split Begleit-Board must not activate Begleit-Modus.
        let dateien_view = lern_core::buehne::Zustand {
            ansicht: "dateien".into(),
            links: Some(lern_core::buehne::Links {
                brett: Some(lern_core::buehne::BrettSicht {
                    id: brett.id,
                    schritt: None,
                    schritte: 0,
                    kisten: Default::default(),
                }),
                ..Default::default()
            }),
            ..Default::default()
        };
        let (dateien_text, _) = live_kontext_mit_didaktik(&v, dateien_view, None, &[], jetzt);
        assert!(
            !dateien_text.contains("Begleit-Modus:"),
            "dateien view must not emit Begleit-Modus: {dateien_text}"
        );
    }

    #[test]
    fn live_context_does_not_leak_zum_brett_kennung_into_unindexed_pdf_begleit() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = Local::now().fixed_offset();

        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("Optik")).unwrap();
        std::fs::write(drive.path().join("Optik/Blatt1.pdf"), b"%PDF-1.4\n").unwrap();
        let vid = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        lern_core::dateien::schalter_setzen(
            &v,
            vid,
            "Optik",
            lern_core::dateien::Schalter::Cortex,
            true,
        )
        .unwrap();
        lern_core::dateien::einlesen(&v, vid).unwrap();
        let blatt1_id = lern_core::dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "Optik/Blatt1.pdf")
            .unwrap()
            .kennung;

        let quellen_dir = v.path("quellen").join("dateien");
        std::fs::create_dir_all(&quellen_dir).unwrap();
        std::fs::write(quellen_dir.join("Skript.pdf"), b"%PDF-1.4\n").unwrap();

        let brett = lern_core::bretter::anlegen(&v, "Übung", None, None, None).unwrap();
        let mut lb = lern_core::loesungsblatt::Loesungsblatt::neu(
            "Übung 1",
            brett.id.parse().unwrap(),
            lern_core::loesungsblatt::Sprache::De,
        );
        lb.datei = Some(blatt1_id);
        lern_core::loesungsblatt::schreiben(&v, lb, None).unwrap();

        let view = lern_core::buehne::Zustand {
            ansicht: "tutor-seite".into(),
            brett: Some(lern_core::buehne::BrettSicht {
                id: brett.id,
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            pdf: Some(lern_core::buehne::PdfStelle {
                datei: "Skript.pdf".into(),
                seite: 3,
                markierung: None,
            }),
            ..Default::default()
        };
        let kontext = live_frei_kontext(&v, view.clone(), None);
        assert_eq!(kontext.datei, None);
        let b = kontext.begleit.expect("unindexed PDF beside board");
        assert_eq!(b.datei, "Skript.pdf");
        assert_eq!(
            b.kennung, None,
            "must never attach Blatt1.pdf's kennung to Skript.pdf"
        );
        let (text, _) = live_kontext_mit_didaktik(&v, view, None, &[], jetzt);
        assert!(!text.contains(&blatt1_id.to_string()), "{text}");
    }

    #[test]
    fn live_context_fails_closed_when_zurueckgehaltene_pdfs_fails() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = Local::now().fixed_offset();

        let quellen_dir = v.path("quellen").join("dateien");
        std::fs::create_dir_all(&quellen_dir).unwrap();
        std::fs::write(quellen_dir.join("Geheim.pdf"), b"%PDF-1.4\n").unwrap();
        let brett =
            lern_core::bretter::begleit::begleit_brett_fuer_datei(&v, "Geheim.pdf", jetzt).unwrap();

        // Replace `faecher/` with a regular file so `zurueckgehaltene_pdfs` returns Err.
        let faecher = v.path("faecher");
        if faecher.is_dir() {
            std::fs::remove_dir_all(&faecher).unwrap();
        }
        std::fs::write(&faecher, "kaputt").unwrap();
        assert!(lern_core::steuerung::zurueckgehaltene_pdfs(&v).is_err());

        let view = lern_core::buehne::Zustand {
            ansicht: "tutor-seite".into(),
            brett: Some(lern_core::buehne::BrettSicht {
                id: brett.id,
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            pdf: Some(lern_core::buehne::PdfStelle {
                datei: "Geheim.pdf".into(),
                seite: 1,
                markierung: Some(lern_core::buehne::Markierung {
                    text: Some("Aufgabe 1".into()),
                    bereich: None,
                    gefunden: Some(true),
                }),
            }),
            ..Default::default()
        };
        let kontext = live_frei_kontext(&v, view.clone(), None);
        assert!(kontext.begleit.is_none());
        assert!(kontext.datei.is_none());
        let (text, _) = live_kontext_mit_didaktik(&v, view, None, &[], jetzt);
        assert!(!text.contains("Geheim.pdf"), "{text}");
        assert!(!text.contains("Aufgabe 1"), "{text}");
    }

    #[test]
    fn blatt_aus_view_disambiguates_same_basename_by_exact_path_and_fach() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();

        let mech = lern_core::objekte::create(&v, lern_core::objekte::Typ::Fach, "Mechanik", None)
            .unwrap();
        let mech_id = mech.id().unwrap();
        let optik =
            lern_core::objekte::create(&v, lern_core::objekte::Typ::Fach, "Optik", None).unwrap();
        let optik_id = optik.id().unwrap();

        let p_mech = lern_core::objekte::create(
            &v,
            lern_core::objekte::Typ::Pruefung,
            "Mechanik Blatt 1",
            Some(mech_id),
        )
        .unwrap();
        let mut dm = lern_core::frontmatter::read(&p_mech.path).unwrap();
        dm.set("art", "uebung");
        dm.set("link", "Blatt1.pdf");
        lern_core::frontmatter::write(&p_mech.path, &dm).unwrap();

        let p_optik = lern_core::objekte::create(
            &v,
            lern_core::objekte::Typ::Pruefung,
            "Optik Blatt 1",
            Some(optik_id),
        )
        .unwrap();
        let mut do_doc = lern_core::frontmatter::read(&p_optik.path).unwrap();
        do_doc.set("art", "uebung");
        do_doc.set("link", "Blatt1.pdf");
        lern_core::frontmatter::write(&p_optik.path, &do_doc).unwrap();

        // Ambiguous basename across two subjects without fach hint must return None.
        let pfade = vec!["Optik/Blatt1.pdf".to_string()];
        assert_eq!(blatt_aus_view(&v, &pfade, None, None), None);
        // With Optik fach hint, returns Optik's sheet instead of Mechanik's.
        assert_eq!(
            blatt_aus_view(&v, &pfade, None, Some(&optik_id.to_string())),
            Some(p_optik.id().unwrap().to_string())
        );

        // Exact path match wins even without a fach hint.
        do_doc.set("link", "Optik/Blatt1.pdf");
        lern_core::frontmatter::write(&p_optik.path, &do_doc).unwrap();
        assert_eq!(
            blatt_aus_view(&v, &pfade, None, None),
            Some(p_optik.id().unwrap().to_string())
        );
    }

    #[test]
    fn live_werkzeuge_refreshes_fachgrenze_per_turn_and_blocks_pdf_stage_on_active_board() {
        use lern_core::dialog::Werkzeugkasten;
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = Local::now().fixed_offset();

        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("Optik")).unwrap();
        std::fs::create_dir(drive.path().join("Mechanik")).unwrap();
        std::fs::write(drive.path().join("Optik/Optik.pdf"), b"%PDF-1.4\n").unwrap();
        std::fs::write(drive.path().join("Mechanik/Mechanik.pdf"), b"%PDF-1.4\n").unwrap();
        let vid = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        for c in ["Optik", "Mechanik"] {
            lern_core::dateien::schalter_setzen(
                &v,
                vid,
                c,
                lern_core::dateien::Schalter::Cortex,
                true,
            )
            .unwrap();
        }
        let brett_optik = lern_core::bretter::whiteboards::anlegen(&v, "Optik", jetzt).unwrap();
        let brett_mech = lern_core::bretter::whiteboards::anlegen(&v, "Mechanik", jetzt).unwrap();
        let skills = skills::waehle(skills::FREI);

        // Without an active board, zeige_pdf stays available.
        let ohne = live_werkzeuge(&v, &skills, None, jetzt).unwrap();
        assert!(
            ohne.werkzeuge().iter().any(|w| w.name == "zeige_pdf"),
            "zeige_pdf should be offered without an active board"
        );

        // With Optik board active on stage: zeige_pdf is blocked and Fachgrenze is Optik.
        let z_optik = lern_core::buehne::Zustand {
            ansicht: "tutor-seite".into(),
            brett: Some(lern_core::buehne::BrettSicht {
                id: brett_optik.id.clone(),
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            ..Default::default()
        };
        lern_core::buehne::zustand_schreiben(&v, &z_optik, jetzt).unwrap();
        let mut k1 = live_werkzeuge(&v, &skills, Some(&brett_optik.id), jetzt).unwrap();
        assert!(
            !k1.werkzeuge().iter().any(|w| w.name == "zeige_pdf"),
            "zeige_pdf must be removed while a board is active"
        );
        let res1 = k1.ausfuehren(&WerkzeugAufruf {
            id: "t1".into(),
            name: "zeige_pdf".into(),
            eingabe: serde_json::json!({"quelle": "Mechanik/Mechanik.pdf", "seite": 1}),
        });
        assert!(res1.fehler, "zeige_pdf must fail while board is active");

        // Switch active board on stage to Mechanik: next turn gets a fresh Fachgrenze for Mechanik.
        let z_mech = lern_core::buehne::Zustand {
            ansicht: "tutor-seite".into(),
            brett: Some(lern_core::buehne::BrettSicht {
                id: brett_mech.id.clone(),
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            ..Default::default()
        };
        lern_core::buehne::zustand_schreiben(&v, &z_mech, jetzt).unwrap();
        let k2 = live_werkzeuge(&v, &skills, Some(&brett_optik.id), jetzt).unwrap();
        assert!(
            !k2.werkzeuge().iter().any(|w| w.name == "zeige_pdf"),
            "zeige_pdf must stay removed on new active board"
        );
        // Verify fresh Fachgrenze via aktuelles_brett -> Mechanik.
        let grenze = lern_core::bretter::fachgrenze::Fachgrenze::neu(
            &v,
            aktuelles_brett(&v, Some(&brett_optik.id), jetzt).as_deref(),
            None,
        );
        assert_eq!(grenze.aktiv.as_deref(), Some("Mechanik"));

        // Closing the board and switching to Explorer drops the session-start board fallback.
        let z_dateien = lern_core::buehne::Zustand {
            ansicht: "dateien".into(),
            ..Default::default()
        };
        lern_core::buehne::zustand_schreiben(&v, &z_dateien, jetzt).unwrap();
        assert_eq!(aktuelles_brett(&v, Some(&brett_optik.id), jetzt), None);
        let k3 = live_werkzeuge(&v, &skills, Some(&brett_optik.id), jetzt).unwrap();
        assert!(
            k3.werkzeuge().iter().any(|w| w.name == "zeige_pdf"),
            "zeige_pdf must be re-enabled after leaving the board for dateien"
        );
    }

    #[test]
    fn merke_vorhaben_drops_stale_proposals_when_frei_stand_changed() {
        use lern_core::dialog::Werkzeugkasten;
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let mut kasten = TutorKasten::neu(
            vault,
            &skills::waehle(skills::FREI),
            Local::now().fixed_offset(),
        )
        .unwrap();
        let res = kasten.ausfuehren(&WerkzeugAufruf {
            id: "1".into(),
            name: "eingang_vorschlag".into(),
            eingabe: serde_json::json!({"titel": "Alt", "text": "Vorschlag"}),
        });
        assert!(!res.fehler, "{}", res.text);
        let vorhaben = kasten.vorhaben();
        assert_eq!(vorhaben.len(), 1);

        let tutor = TutorState::default();
        let stand = tutor.frei_stand.load(Ordering::SeqCst);
        let behalten = merke_vorhaben(&tutor, stand, vorhaben.to_vec());
        assert_eq!(behalten.len(), 1);
        assert!(sperre(&tutor.wartend).contains_key(&vorhaben[0].id));

        // Leaving the chat increments frei_stand and clears wartend.
        tutor.vergiss_frei();
        let veraltet = merke_vorhaben(&tutor, stand, vorhaben.to_vec());
        assert!(veraltet.is_empty());
        assert!(sperre(&tutor.wartend).is_empty());
    }

    #[test]
    fn zero_output_rate_does_not_panic_or_lock_echo_window() {
        struct NullRateAusgabe;
        impl Ausgabe for NullRateAusgabe {
            fn gib(&self, _: &[f32]) {}
            fn freigeben(&self) {}
            fn uebrig(&self) -> usize {
                24_000
            }
            fn rate(&self) -> u32 {
                0
            }
            fn still(&self) {}
        }

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let skills = skills::waehle(skills::FREI);
        let tools = TutorKasten::neu(vault.clone(), &skills, Local::now().fixed_offset()).unwrap();
        let ende = Arc::new(AtomicBool::new(false));
        let mic = Box::new(FakeMic {
            chunks: VecDeque::from([vec![0.1; 160]]),
            fertig: Some(Arc::clone(&ende)),
            nach_stimme: None,
        });
        let ton_samples = Arc::new(Mutex::new(0));
        let mut sender = FakeSchreiber {
            ton_samples: Arc::clone(&ton_samples),
            ton_spitze: Arc::default(),
            ausgefuehrt: Arc::default(),
            beantwortet: std::collections::HashSet::new(),
        };
        let mut receiver = EinmalLeser(VecDeque::new());
        let vault_neu = vault;
        let skills_neu = skills;
        let regeln = Regeln {
            unterbrechen_erlaubt: false,
            ..Regeln::default()
        };
        let res = warte_auf(gemini_loop(
            mic,
            Arc::new(NullRateAusgabe),
            &mut sender,
            &mut receiver,
            tools,
            move |zeit| TutorKasten::neu(vault_neu.clone(), &skills_neu, zeit),
            &ende,
            &regeln,
            || true,
            |_| {},
            |_, _, _, _, _| Ok(()),
        ));
        assert_eq!(res, Ok(()));
        assert!(
            *sperre(&ton_samples) > 0,
            "rate == 0 must not trigger a multi-hour echo lock that drops user audio"
        );
    }

    #[test]
    fn chat_brett_survives_non_empty_views_and_is_ignored_in_explorer() {
        use lern_core::bretter::{plan, whiteboards};
        use lern_core::dialog::Werkzeugkasten;
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = Local::now().fixed_offset();

        let kopf = whiteboards::anlegen_frei(&v, "Wellen", None, jetzt).unwrap();
        plan::plan_frei(&v, &kopf.id, "1. Eins\n2. Zwei", jetzt).unwrap();
        plan::weiter(&v, &kopf.id, jetzt).unwrap();

        let tutor_view = lern_core::buehne::Zustand {
            ansicht: "tutor-seite".into(),
            brett: None,
            ..Default::default()
        };
        let kontext = live_frei_kontext(&v, tutor_view.clone(), Some(&kopf.id));
        assert_eq!(
            kontext.brett.as_ref().map(|b| b.id.as_str()),
            Some(kopf.id.as_str())
        );
        let (text, _) = live_kontext_aus_frei(&v, &kontext, &[], jetzt);
        assert!(text.contains("Offenes Brett: Wellen"), "{text}");
        assert!(text.contains("jetzt Schritt 1 von 2: „Eins“"), "{text}");

        let skills = skills::waehle(skills::FREI);
        let kasten = live_werkzeuge_aus_kontext(&v, &skills, &kontext, jetzt).unwrap();
        assert!(
            !kasten.werkzeuge().iter().any(|w| w.name == "zeige_pdf"),
            "zeige_pdf must stay blocked for active chat_brett on tutor-seite"
        );

        // Turn 1+ refreshes tools and active board from persisted stage state.
        lern_core::buehne::zustand_schreiben(&v, &tutor_view, jetzt).unwrap();
        assert_eq!(
            aktuelles_brett(&v, Some(&kopf.id), jetzt),
            Some(kopf.id.clone())
        );
        let kasten_zug1 = live_werkzeuge(&v, &skills, Some(&kopf.id), jetzt).unwrap();
        assert!(
            !kasten_zug1
                .werkzeuge()
                .iter()
                .any(|w| w.name == "zeige_pdf"),
            "live_werkzeuge must keep chat_brett fallback on tutor-seite"
        );

        let heute_view = lern_core::buehne::Zustand {
            ansicht: "heute".into(),
            brett: None,
            ..Default::default()
        };
        let heute_kontext = live_frei_kontext(&v, heute_view, Some(&kopf.id));
        assert_eq!(
            heute_kontext.brett.as_ref().map(|b| b.id.as_str()),
            Some(kopf.id.as_str())
        );

        let explorer_view = lern_core::buehne::Zustand {
            ansicht: "dateien".into(),
            brett: None,
            ..Default::default()
        };
        let explorer_kontext = live_frei_kontext(&v, explorer_view.clone(), Some(&kopf.id));
        assert!(explorer_kontext.brett.is_none());
        let (explorer_text, explorer_didaktik) =
            live_kontext_aus_frei(&v, &explorer_kontext, &[], jetzt);
        assert!(explorer_didaktik.is_none());
        assert!(
            !explorer_text.contains("Laufende Lektion"),
            "{explorer_text}"
        );

        lern_core::buehne::zustand_schreiben(&v, &explorer_view, jetzt).unwrap();
        assert_eq!(aktuelles_brett(&v, Some(&kopf.id), jetzt), None);
        let kasten_dateien = live_werkzeuge(&v, &skills, Some(&kopf.id), jetzt).unwrap();
        assert!(
            kasten_dateien
                .werkzeuge()
                .iter()
                .any(|w| w.name == "zeige_pdf"),
            "live_werkzeuge must drop chat_brett fallback in dateien"
        );
    }

    #[test]
    fn live_context_blocks_read_locked_folder_in_begleit_and_pdf_fallback() {
        use lern_core::dialog::Werkzeugkasten;
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = Local::now().fixed_offset();

        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("Privat")).unwrap();
        std::fs::write(drive.path().join("Privat/Entwurf.pdf"), b"%PDF-1.4\n").unwrap();
        let vid = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        lern_core::dateien::einlesen(&v, vid).unwrap();
        let entwurf_id = lern_core::dateien::dateien(&v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "Privat/Entwurf.pdf")
            .unwrap()
            .kennung
            .to_string();

        let begleit_brett =
            lern_core::bretter::begleit::begleit_brett_fuer_datei(&v, &entwurf_id, jetzt).unwrap();
        let normales_brett = lern_core::bretter::anlegen(&v, "Notizen", None, None, None).unwrap();

        let fach =
            lern_core::objekte::create(&v, lern_core::objekte::Typ::Fach, "Optik", None).unwrap();
        let pruefung = lern_core::objekte::create(
            &v,
            lern_core::objekte::Typ::Pruefung,
            "Privatblatt",
            fach.id(),
        )
        .unwrap();
        let mut p_doc = lern_core::frontmatter::read(&pruefung.path).unwrap();
        p_doc.set("art", "uebung");
        p_doc.set("link", "Privat/Entwurf.pdf");
        lern_core::frontmatter::write(&pruefung.path, &p_doc).unwrap();

        lern_core::dateien::schalter_setzen(
            &v,
            vid,
            "Privat",
            lern_core::dateien::Schalter::Lesen,
            false,
        )
        .unwrap();

        assert_eq!(
            datei_fuer_pfad(&v, "Privat/Entwurf.pdf"),
            PdfDateiFund::Gesperrt
        );
        assert_eq!(datei_fuer_pfad(&v, "Entwurf.pdf"), PdfDateiFund::Gesperrt);

        let skills = skills::waehle(skills::FREI);
        for (brett_id, pdf_pfad) in [
            (&begleit_brett.id, "Privat/Entwurf.pdf"),
            (&normales_brett.id, "Privat/Entwurf.pdf"),
            (&normales_brett.id, "Entwurf.pdf"),
        ] {
            let view = lern_core::buehne::Zustand {
                ansicht: "tutor-seite".into(),
                brett: Some(lern_core::buehne::BrettSicht {
                    id: brett_id.clone(),
                    schritt: None,
                    schritte: 0,
                    kisten: Default::default(),
                }),
                pdf: Some(lern_core::buehne::PdfStelle {
                    datei: pdf_pfad.into(),
                    seite: 4,
                    markierung: Some(lern_core::buehne::Markierung {
                        text: Some("Vertraulich".into()),
                        bereich: None,
                        gefunden: Some(true),
                    }),
                }),
                ..Default::default()
            };
            let kontext = live_frei_kontext(&v, view, None);
            assert_eq!(kontext.datei, None, "datei must stay None for {pdf_pfad}");
            assert!(
                kontext.begleit.is_none(),
                "begleit must stay None for {pdf_pfad}"
            );
            assert_eq!(kontext.blatt, None, "blatt must stay None for {pdf_pfad}");
            let (text, _) = live_kontext_aus_frei(&v, &kontext, &[], jetzt);
            assert!(!text.contains("Entwurf.pdf"), "{text}");
            assert!(!text.contains("Vertraulich"), "{text}");
            assert!(!text.contains("Begleit-Modus:"), "{text}");
            let kasten = live_werkzeuge_aus_kontext(&v, &skills, &kontext, jetzt).unwrap();
            assert!(
                !kasten.werkzeuge().iter().any(|w| w.name == "zeige_pdf"),
                "zeige_pdf must remain blocked when locked PDF cannot enter Begleit-Modus"
            );
        }
    }
}
