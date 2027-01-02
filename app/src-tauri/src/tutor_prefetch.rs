//! Speculative background prefetch for the next „Weiter“ step in live lessons and exercises
//! (Karte 3358).
//!
//! Runs strictly on the dedicated background slot (`TutorState::hintergrund_belege`) so it never
//! blocks `tutor.panel`. Read tools execute live while write/side-effect tools are dry-run
//! validated and staged in [`PufferKasten`] until the learner actually clicks „Weiter“.

use std::sync::atomic::Ordering;
use std::sync::Mutex;
use std::time::Instant;

use chrono::{DateTime, FixedOffset, Local};
use lern_core::bretter::fachgrenze::Fachgrenze;
use lern_core::bretter::plan::{self, PrefetchZiel};
use lern_core::bretter::protokoll;
use lern_core::dialog::{Ergebnis, WerkzeugAufruf, WerkzeugDef, Werkzeugkasten};
use lern_core::ki::budgetstand;
use lern_core::skills::{self, Klasse};
use lern_core::verbindungen::{
    Verbindung, ART_ABO, ART_EIGENER_SERVER, ART_GOOGLE_API, ART_OPENAI_ABO, ART_OPENAI_API,
    ART_OPENROUTER,
};
use lern_core::Vault;
use lern_ki_http::{
    frei_zug_mit_optionen, Anbieter, Client, FreiOptionen, Gemini, GeminiKonfig, Konfig, OpenAi,
    OpenAiKonfig,
};
use lern_mcp::tutor::TutorKasten;
use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::{Emitter, Manager};
use tokio::sync::watch;

use crate::tutor::{TutorState, TutorStueck};
use crate::tutor_frei::{
    aktive_grenze, assembler_system_zusatz, begleit_lage, didaktik_zustand, frage_kontext,
    fuer_modell, gemessen, lauf_aus, leitplanken_fuer, max_tokens_fuer, merke_mit_aufruf,
    merke_vorhaben, sperre_zeige_pdf, FreiErgebnis, FreiKontext, Zweck,
};
use crate::{verbindungen, AppState};

/// Minimum remaining API budget (USD) required to run speculative background prefetching.
pub const PREFETCH_MIN_BUDGET_USD: f64 = 0.50;

/// Cache key binding a prefetched turn to the exact board, plan, target step, chat generation,
/// and board log length. Any intermediate question, help click, or board edit mismatches it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrefetchKey {
    pub brett: String,
    pub plan_id: String,
    pub ziel: PrefetchZiel,
    pub frei_stand: u64,
    pub verlauf_len: usize,
    pub log_len: usize,
}

/// Completed speculative turn ready to be committed on the next „Weiter“ click.
#[derive(Debug, Clone)]
pub struct PrefetchErgebnis {
    pub text: String,
    pub gepuffert: Vec<WerkzeugAufruf>,
    pub geholt: Vec<String>,
    pub abgelehnt: bool,
    pub kosten_usd: f64,
    pub warnungen: Vec<String>,
    pub modell: String,
    pub gemeldet_modell: Option<String>,
    pub aufwand: String,
    pub stop_grund: Option<String>,
    pub werkzeug_runden: u32,
    pub wahl: Vec<skills::Skill>,
    pub begleit: Option<lern_core::bretter::begleit::Begleit>,
    pub grenze: Fachgrenze,
}

enum PrefetchZustand {
    Laufend(watch::Receiver<Option<Result<PrefetchErgebnis, String>>>),
    Fertig(Box<PrefetchErgebnis>),
}

struct PrefetchEintrag {
    key: PrefetchKey,
    abbruch: watch::Sender<bool>,
    zustand: PrefetchZustand,
}

/// Holds at most one active or ready speculative prefetch across the app.
#[derive(Default)]
pub struct PrefetchState {
    eintrag: Mutex<Option<PrefetchEintrag>>,
}

/// Staging tool box for speculative prefetch runs: read tools run live through [`TutorKasten`];
/// write and stage tools are dry-run validated and buffered as [`WerkzeugAufruf`]s without
/// mutating the board log or stage.
pub(crate) struct PufferKasten {
    innen: TutorKasten,
    vault: Vault,
    gepuffert: Vec<WerkzeugAufruf>,
}

impl PufferKasten {
    pub(crate) fn neu(innen: TutorKasten, vault: Vault) -> Self {
        Self {
            innen,
            vault,
            gepuffert: Vec::new(),
        }
    }

    pub(crate) fn gepuffert(&self) -> &[WerkzeugAufruf] {
        &self.gepuffert
    }

    pub(crate) fn geholt(&self) -> &[String] {
        self.innen.geholt()
    }
}

impl Werkzeugkasten for PufferKasten {
    fn werkzeuge(&self) -> Vec<WerkzeugDef> {
        self.innen.werkzeuge()
    }

    fn ausfuehren(&mut self, aufruf: &WerkzeugAufruf) -> Ergebnis {
        match skills::werkzeug(&aufruf.name).map(|w| w.klasse) {
            Some(Klasse::Lesen) => self.innen.ausfuehren(aufruf),
            Some(Klasse::Stunde | Klasse::Anmerken) => {
                let mut trocken = aufruf.clone();
                if let Some(obj) = trocken.eingabe.as_object_mut() {
                    obj.insert("trocken".into(), Value::Bool(true));
                }
                let erg = self.innen.ausfuehren(&trocken);
                if !erg.fehler {
                    self.gepuffert.push(aufruf.clone());
                }
                erg
            }
            Some(Klasse::Zeigen | Klasse::Vorschlagen) => {
                if let Err(e) = crate::pruefung::pruefe_tutor_nicht_stumm(&self.vault) {
                    return Ergebnis::nein(e);
                }
                if !aufruf.eingabe.is_object() {
                    return Ergebnis::nein(format!(
                        "Fehler: `{}` erwartet ein JSON-Objekt als Eingabe.",
                        aufruf.name
                    ));
                }
                self.gepuffert.push(aufruf.clone());
                Ergebnis::gut(json!({"vorgemerkt": true, "trocken": true}).to_string())
            }
            None => self.innen.ausfuehren(aufruf),
        }
    }
}

/// Computes the exact [`PrefetchKey`] and write-free preview order for the next „Weiter“ on
/// `brett`, or `Ok(None)` when no prefetchable step follows.
pub fn schluessel_fuer(
    vault: &Vault,
    tutor: &TutorState,
    brett: &str,
) -> Result<Option<(PrefetchKey, String)>, String> {
    let Some(plan_id) = plan::laufender_plan(vault, brett).map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let Some((ziel, auftrag)) =
        plan::naechster_auftrag_vorschau(vault, brett).map_err(|e| e.to_string())?
    else {
        return Ok(None);
    };
    let log_len = protokoll::lesen(vault, Some(brett))
        .map(|l| l.len())
        .map_err(|e| e.to_string())?;
    let frei_stand = tutor.frei_stand.load(Ordering::SeqCst);
    let verlauf_len = tutor
        .frei
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .verlauf()
        .len();
    Ok(Some((
        PrefetchKey {
            brett: brett.to_string(),
            plan_id,
            ziel,
            frei_stand,
            verlauf_len,
            log_len,
        },
        auftrag,
    )))
}

/// Cost and exam guard: allows prefetch only when no written mock exam is active (fail-closed)
/// and the connection is either a supported flat-rate subscription or an API connection with
/// enough remaining budget headroom.
pub fn prefetch_erlaubt(vault: &Vault, verbindung: &Verbindung) -> bool {
    if crate::pruefung::pruefe_tutor_nicht_stumm(vault).is_err() {
        return false;
    }
    match verbindung.art.as_str() {
        ART_OPENAI_ABO => true,
        // shortcut: ART_ABO runs MCP tools out-of-process without PufferKasten; enable once
        // abo_motor supports staged tool buffering without direct board writes.
        ART_ABO => false,
        // An own server answers one request after the other: a guess would hold up the question.
        ART_EIGENER_SERVER => false,
        _ => {
            let Ok(b) = budgetstand(vault) else {
                return false;
            };
            if b.rest_usd < PREFETCH_MIN_BUDGET_USD {
                return false;
            }
            if let Some(&limit) = b.budget_je_verbindung.get(&verbindung.id) {
                let aus = b
                    .ausgegeben_je_verbindung
                    .get(&verbindung.id)
                    .copied()
                    .unwrap_or(0.0);
                if (limit - aus) < PREFETCH_MIN_BUDGET_USD {
                    return false;
                }
            }
            true
        }
    }
}

impl PrefetchState {
    /// Cancels and drops any running or ready prefetch entry for `brett`.
    pub fn invalidiere(&self, brett: &str) {
        let mut slot = self.eintrag.lock().unwrap_or_else(|e| e.into_inner());
        if slot.as_ref().is_some_and(|e| e.key.brett == brett) {
            if let Some(alt) = slot.take() {
                alt.abbruch.send_replace(true);
            }
        }
    }

    /// Cancels and drops any prefetch entry regardless of board (e.g. on vault switch).
    pub fn invalidiere_alle(&self) {
        let mut slot = self.eintrag.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(alt) = slot.take() {
            alt.abbruch.send_replace(true);
        }
    }

    /// Registers a new in-flight slot for `key`, cancelling any prior entry (enforcing max 1).
    fn registriere(
        &self,
        key: PrefetchKey,
    ) -> (
        watch::Receiver<bool>,
        watch::Sender<Option<Result<PrefetchErgebnis, String>>>,
    ) {
        let (abbruch_tx, abbruch_rx) = watch::channel(false);
        let (erg_tx, erg_rx) = watch::channel(None);
        let mut slot = self.eintrag.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(alt) = slot.take() {
            alt.abbruch.send_replace(true);
        }
        *slot = Some(PrefetchEintrag {
            key,
            abbruch: abbruch_tx,
            zustand: PrefetchZustand::Laufend(erg_rx),
        });
        (abbruch_rx, erg_tx)
    }

    /// Marks the slot for `key` as finished if it is still the active entry, or drops it on error.
    fn abschliessen(&self, key: &PrefetchKey, ergebnis: Result<PrefetchErgebnis, String>) {
        let mut slot = self.eintrag.lock().unwrap_or_else(|e| e.into_inner());
        if slot.as_ref().is_some_and(|e| e.key == *key) {
            match ergebnis {
                Ok(erg) => {
                    if let Some(e) = slot.as_mut() {
                        e.zustand = PrefetchZustand::Fertig(Box::new(erg));
                    }
                }
                Err(_) => {
                    slot.take();
                }
            }
        }
    }

    /// Returns a ready prefetched result immediately or joins an in-flight prefetch for `key`.
    /// Stale entries for the same board are cancelled and dropped.
    pub async fn hole_oder_join(&self, key: &PrefetchKey) -> Option<PrefetchErgebnis> {
        let (mut rx, _keep_abbruch) = {
            let mut slot = self.eintrag.lock().unwrap_or_else(|e| e.into_inner());
            let eintrag = slot.as_ref()?;
            if eintrag.key != *key {
                if eintrag.key.brett == key.brett {
                    if let Some(alt) = slot.take() {
                        alt.abbruch.send_replace(true);
                    }
                }
                return None;
            }
            let genommen = slot.take()?;
            match genommen.zustand {
                PrefetchZustand::Fertig(erg) => return Some(*erg),
                PrefetchZustand::Laufend(rx) => (rx, genommen.abbruch),
            }
        };
        let _ = rx.wait_for(Option::is_some).await;
        let ergebnis = rx.borrow().clone().and_then(Result::ok);
        ergebnis
    }
}

/// Runs a single speculative prefetch turn against `anbieter` using [`PufferKasten`] and stores
/// the result in `prefetch`. Claims `tutor.hintergrund_belege()` so `tutor.panel` is never
/// blocked.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn fuehre_prefetch_aus<A: Anbieter + Sync>(
    anbieter: &A,
    prefetch: &PrefetchState,
    tutor: &TutorState,
    vault: &Vault,
    key: PrefetchKey,
    auftrag: String,
    kontext: &FreiKontext,
    modell: &str,
    aufwand: &str,
    leitplanken: &str,
    index_extern_aktuell: bool,
) -> Result<(), String> {
    if crate::pruefung::pruefe_tutor_nicht_stumm(vault).is_err() {
        return Ok(());
    }
    let (mut abbruch_rx, erg_tx) = prefetch.registriere(key.clone());
    let Some(_hg_belegt) = tutor.hintergrund_belege() else {
        let err = "Hintergrund-Slot belegt".to_string();
        let _ = erg_tx.send(Some(Err(err.clone())));
        prefetch.abschliessen(&key, Err(err));
        return Ok(());
    };
    if *abbruch_rx.borrow() || crate::pruefung::pruefe_tutor_nicht_stumm(vault).is_err() {
        let err = "Prefetch abgebrochen".to_string();
        let _ = erg_tx.send(Some(Err(err.clone())));
        prefetch.abschliessen(&key, Err(err));
        return Ok(());
    }

    let jetzt = Local::now().fixed_offset();
    let (verlauf, geholt, sitzung) = {
        let f = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
        (fuer_modell(f.verlauf()), f.geholt().to_vec(), f.id())
    };
    let wahl = wahl_fuer_prefetch(vault, kontext, &geholt);
    let begleit = begleit_lage(vault, kontext, &auftrag, false, Zweck::Gespraech).map(|b| *b);
    let grenze = fachgrenze_fuer(vault, kontext, &auftrag);
    // Always suppress PDF stage switches during speculative background prefetch so live read tools
    // like `suche` never flip the user's open PDF in the background.
    let innen = TutorKasten::mit_werkzeugen(
        lern_mcp::Werkzeuge::new(vault.clone()).mit_index_extern_aktuell(index_extern_aktuell),
        &wahl,
        jetzt,
    )?
    .mit_auftrag(&auftrag)
    .mit_begleit(begleit.clone())
    .mit_offener_datei(kontext.datei.clone())
    .mit_offenem_brett(kontext.brett.as_ref().map(|b| b.id.clone()))
    .mit_grenze(grenze.clone())
    .ohne_pdf_buehne();
    let mut kasten = PufferKasten::neu(innen, vault.clone());
    let rk_text = frage_kontext(vault, kontext, jetzt);
    let didaktik = didaktik_zustand(vault, kontext, &verlauf, Some(&auftrag), Zweck::Gespraech);
    let system_zusatz = assembler_system_zusatz(vault, sitzung, leitplanken, None, &[]);
    let optionen = FreiOptionen {
        aufwand: Some(aufwand),
        system_skript_kontext: "",
        system_zusatz: &system_zusatz,
        zusatz_werkzeug: None,
        web_suche: None,
        didaktik: didaktik.as_ref(),
        assembler_vorlauf: None,
        max_such_runden: Some(1),
    };
    let mut stumm = |_: &str| {};

    let lauf = tokio::select! {
        biased;
        _ = abbruch_rx.wait_for(|&a| a) => Err("Prefetch abgebrochen".to_string()),
        res = frei_zug_mit_optionen(
            anbieter,
            vault,
            &mut kasten,
            &wahl,
            &rk_text,
            &verlauf,
            &auftrag,
            &[],
            optionen,
            &mut stumm,
        ) => res.map_err(|e| e.to_string()),
    };

    let verlauf_unveraendert = tutor
        .frei
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .verlauf()
        .len()
        == key.verlauf_len;
    let noch_gueltig = !*abbruch_rx.borrow()
        && tutor.frei_stand.load(Ordering::SeqCst) == key.frei_stand
        && verlauf_unveraendert
        && crate::pruefung::pruefe_tutor_nicht_stumm(vault).is_ok();

    let ergebnis = match lauf {
        Ok(a) if noch_gueltig => Ok(PrefetchErgebnis {
            text: a.text,
            gepuffert: kasten.gepuffert().to_vec(),
            geholt: kasten.geholt().to_vec(),
            abgelehnt: a.abgelehnt,
            kosten_usd: a.kosten_usd,
            warnungen: a.warnungen,
            modell: modell.to_string(),
            gemeldet_modell: a.modell,
            aufwand: aufwand.to_string(),
            stop_grund: a.stop_grund,
            werkzeug_runden: a.werkzeug_runden,
            wahl,
            begleit,
            grenze,
        }),
        Ok(_) => Err("Prefetch veraltet".to_string()),
        Err(e) => Err(e),
    };

    let _ = erg_tx.send(Some(ergebnis.clone()));
    prefetch.abschliessen(&key, ergebnis);
    Ok(())
}

/// Commits a prefetched turn on „Weiter“: advances `plan::weiter`, replays staged write tools
/// through a real [`TutorKasten`], emits the cached text immediately via `kanal`, and persists
/// the chat exchange.
#[allow(clippy::too_many_arguments)]
pub(crate) fn committen(
    app: Option<&tauri::AppHandle>,
    vault: &Vault,
    tutor: &TutorState,
    brett: &str,
    kontext: &FreiKontext,
    kanal: Option<&Channel<TutorStueck>>,
    mut erg: PrefetchErgebnis,
    index_extern_aktuell: bool,
    jetzt: DateTime<FixedOffset>,
) -> Result<FreiErgebnis, String> {
    let beginn = Instant::now();
    crate::pruefung::pruefe_tutor_nicht_stumm(vault)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let auftrag = plan::weiter(vault, brett, jetzt).map_err(|e| e.to_string())?;

    let start_stand = tutor.frei_stand.load(Ordering::SeqCst);
    // Stream cached text immediately in 0 ms.
    if let Some(kanal) = kanal {
        if !erg.text.is_empty() {
            let _ = kanal.send(TutorStueck {
                text: erg.text.clone(),
                ..TutorStueck::default()
            });
        }
    }

    let mut alle_geholt = erg.geholt;
    let mut karten = Vec::new();
    let mut vorhaben_roh = Vec::new();
    if !erg.gepuffert.is_empty() {
        // Include skills dynamically fetched via `faehigkeit_holen` during prefetch so replayed
        // write tools from those skills are authorized on commit.
        let mut commit_wahl = erg.wahl;
        for name in &alle_geholt {
            if !commit_wahl.iter().any(|s| s.name == *name) {
                if let Some((skill, _)) = skills::geholt(name) {
                    commit_wahl.push(skill);
                }
            }
        }
        let kein_zeige_pdf = sperre_zeige_pdf(kontext, false, &auftrag);
        let _ = index_extern_aktuell;
        // Write-tool replay touches board/hour logs only, never search index rebuilds.
        let mut kasten = TutorKasten::mit_werkzeugen(
            lern_mcp::Werkzeuge::new(vault.clone()).mit_index_extern_aktuell(true),
            &commit_wahl,
            jetzt,
        )?
        .mit_auftrag(&auftrag)
        .mit_begleit(erg.begleit)
        .mit_offener_datei(kontext.datei.clone())
        .mit_offenem_brett(Some(brett.to_string()))
        .mit_grenze(erg.grenze);
        if kein_zeige_pdf {
            kasten = kasten.ohne_pdf_buehne();
        }

        let mut geschrieben = false;
        for aufruf in &erg.gepuffert {
            let res = kasten.ausfuehren(aufruf);
            if res.fehler {
                erg.warnungen.push(format!(
                    "Werkzeug `{}` beim Commit: {}",
                    aufruf.name, res.text
                ));
            } else {
                geschrieben = true;
            }
        }
        if geschrieben {
            if let Some(app) = app {
                let _ = app.emit(crate::brett::VERLAUF_EREIGNIS, ());
            }
        }
        alle_geholt.extend_from_slice(kasten.geholt());
        karten = kasten.karten().to_vec();
        vorhaben_roh = kasten.vorhaben().to_vec();
    }

    if tutor.frei_stand.load(Ordering::SeqCst) == start_stand && !alle_geholt.is_empty() {
        tutor
            .frei
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .merke_geholt(&alle_geholt);
    }

    let mut messung = gemessen(beginn, Some(beginn), erg.werkzeug_runden);
    messung.gemeldet = Some(erg.gemeldet_modell.clone().unwrap_or_default());
    if let Err(e) = merke_mit_aufruf(
        tutor,
        vault,
        start_stand,
        jetzt,
        &auftrag,
        &erg.text,
        &erg.modell,
        &erg.aufwand,
        &messung,
    ) {
        erg.warnungen
            .insert(0, format!("Der Chat ließ sich nicht sichern: {e}"));
    }

    let vorhaben = merke_vorhaben(tutor, start_stand, vorhaben_roh);
    if let Some(app) = app {
        crate::bauen::anstossen(app, vault, brett);
    }

    Ok(FreiErgebnis {
        text: erg.text,
        abgelehnt: erg.abgelehnt,
        kosten_usd: erg.kosten_usd,
        warnungen: erg.warnungen,
        karten,
        vorhaben,
        meldung: lern_core::modellmeldung::melde(
            &erg.modell,
            &erg.aufwand,
            erg.gemeldet_modell.as_deref(),
        ),
        stop_grund: erg.stop_grund,
    })
}

/// Spawns a non-blocking background prefetch for the next „Weiter“ step on `brett` when allowed
/// by cost, exam, and preview guards.
pub fn anstossen(app: tauri::AppHandle, brett: String, kontext: FreiKontext) {
    tokio::spawn(async move {
        let state = app.state::<AppState>();
        let tutor = app.state::<TutorState>();
        let Ok(vault) = crate::aktueller_vault(&state) else {
            return;
        };
        let Ok(Some((key, auftrag))) = schluessel_fuer(&vault, &tutor, &brett) else {
            return;
        };
        let Ok(daten) = crate::sicherung::daten_ordner(&app) else {
            return;
        };
        let Ok((v, modell, aufwand)) = lauf_aus(&daten, Zweck::Gespraech, kontext.modell.as_ref())
        else {
            return;
        };
        if !prefetch_erlaubt(&vault, &v) {
            return;
        }
        let max_tokens = max_tokens_fuer(Zweck::Gespraech);
        let geheimnis = if v.art == ART_OPENAI_ABO {
            match verbindungen::chatgpt_token(false).await {
                Ok(t) => t,
                Err(_) => return,
            }
        } else {
            match verbindungen::key(&v, false).await {
                Ok(Some(k)) => k,
                _ => return,
            }
        };
        let leitplanken = leitplanken_fuer(&v, &modell, false);
        let index_extern_aktuell = state
            .such_index
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some();

        let _ = match v.art.as_str() {
            ART_OPENAI_ABO | ART_OPENAI_API | ART_OPENROUTER => {
                let konfig = OpenAiKonfig {
                    modell: modell.clone(),
                    max_tokens,
                    aufwand: Some(aufwand.clone()),
                    abo: v.art == ART_OPENAI_ABO,
                    ..OpenAiKonfig::default()
                };
                let Ok(client) = OpenAi::neu(&geheimnis, konfig) else {
                    return;
                };
                let client = client.mit_verbindung(Some(v.id.clone()));
                fuehre_prefetch_aus(
                    &client,
                    &state.prefetch,
                    &tutor,
                    &vault,
                    key,
                    auftrag,
                    &kontext,
                    &modell,
                    &aufwand,
                    &leitplanken,
                    index_extern_aktuell,
                )
                .await
            }
            ART_GOOGLE_API => {
                let konfig = GeminiKonfig {
                    modell: modell.clone(),
                    max_tokens,
                    aufwand: Some(aufwand.clone()),
                    ..GeminiKonfig::default()
                };
                let Ok(client) = Gemini::neu(&geheimnis, konfig) else {
                    return;
                };
                let client = client.mit_verbindung(Some(v.id.clone()));
                fuehre_prefetch_aus(
                    &client,
                    &state.prefetch,
                    &tutor,
                    &vault,
                    key,
                    auftrag,
                    &kontext,
                    &modell,
                    &aufwand,
                    &leitplanken,
                    index_extern_aktuell,
                )
                .await
            }
            _ => {
                let konfig = Konfig {
                    modell: modell.clone(),
                    max_tokens,
                    aufwand: aufwand.clone(),
                    ..Konfig::default()
                };
                let Ok(client) = Client::neu(&geheimnis, konfig) else {
                    return;
                };
                let client = client.mit_verbindung(Some(v.id.clone()));
                fuehre_prefetch_aus(
                    &client,
                    &state.prefetch,
                    &tutor,
                    &vault,
                    key,
                    auftrag,
                    &kontext,
                    &modell,
                    &aufwand,
                    &leitplanken,
                    index_extern_aktuell,
                )
                .await
            }
        };
    });
}

fn wahl_fuer_prefetch(vault: &Vault, k: &FreiKontext, geholt: &[String]) -> Vec<skills::Skill> {
    let basis = skills::fuer_brett(
        vault,
        &k.ansicht,
        k.brett.as_ref().map(|b| b.id.as_str()),
        k.blatt.is_some(),
    );
    let namen = skills::mit_geholten(&basis, geholt);
    skills::waehle(&namen)
}

fn fachgrenze_fuer(vault: &Vault, k: &FreiKontext, auftrag: &str) -> Fachgrenze {
    match &k.grenze {
        Some(g) => (**g).clone(),
        None => aktive_grenze(vault, k, Local::now().fixed_offset()).mit_frage(vault, auftrag),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;

    use lern_core::altpruefung::{Art as PruefungArt, Pruefung};
    use lern_core::bretter::plan::{plan_aus, LektionWunsch};
    use lern_core::buehne::BrettSicht;
    use lern_core::dateien;
    use lern_core::dialog::{Bitte, Stop, Zug};
    use lern_core::ki::Verbrauch;
    use lern_core::probepruefung;
    use lern_core::verbindungen::{Modelle, ART_API};
    use lern_core::Id;

    struct MockAnbieter {
        aufrufe: Arc<AtomicUsize>,
        brett: String,
        text: String,
        verzoegrung: Option<std::time::Duration>,
    }

    impl Anbieter for MockAnbieter {
        fn modell_name(&self) -> &str {
            "mock-modell"
        }

        fn antwort_grenze(&self) -> u32 {
            1024
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            100
        }

        fn kostet(&self) -> bool {
            false
        }

        async fn sende_bitte(
            &self,
            _bitte: &Bitte,
            senden: &mut (dyn FnMut(&str) + Send),
        ) -> Result<Zug, lern_ki_http::HttpFehler> {
            if let Some(d) = self.verzoegrung {
                tokio::time::sleep(d).await;
            }
            let nr = self.aufrufe.fetch_add(1, Ordering::SeqCst);
            if nr == 0 {
                // Emit a valid `brett_block` write tool call during prefetch.
                return Ok(Zug {
                    modell: "mock-modell".into(),
                    text: String::new(),
                    aufrufe: vec![WerkzeugAufruf {
                        id: "call_1".into(),
                        name: "brett_block".into(),
                        eingabe: json!({
                            "brett": self.brett,
                            "elemente": [{
                                "art": "text",
                                "x": 0,
                                "y": 0,
                                "text": "Der Fluss durch eine Fläche."
                            }],
                            "block": {
                                "art": "rechnen",
                                "thema": "Fluss",
                                "schritte": [
                                    {
                                        "kachel": 1,
                                        "teil": "start",
                                        "satz": "Wir starten mit dem Fluss durch eine Fläche."
                                    },
                                    {
                                        "kachel": 1,
                                        "teil": "ergebnis",
                                        "satz": "So ergibt sich der gesamte elektrische Fluss."
                                    }
                                ]
                            }
                        }),
                    }],
                    stop: Stop::Werkzeug,
                    verbrauch: Verbrauch::default(),
                    roh: None,
                });
            }
            senden(&self.text);
            Ok(Zug {
                modell: "mock-modell".into(),
                text: self.text.clone(),
                aufrufe: Vec::new(),
                stop: Stop::Ende,
                verbrauch: Verbrauch::default(),
                roh: None,
            })
        }
    }

    fn test_lektion() -> (tempfile::TempDir, Vault, String, FreiKontext) {
        // Prefer /dev/shm on Linux containers so overlayfs fsync latency does not flake the <50ms test.
        let dir = tempfile::tempdir_in("/dev/shm").unwrap_or_else(|_| tempfile::tempdir().unwrap());
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, "T3", dateien::Schalter::Cortex, true).unwrap();
        let wunsch: LektionWunsch = serde_json::from_value(json!({
            "cortex": "T3",
            "was": "Gauß",
            "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}
        }))
        .unwrap();
        let plan = plan_aus("Titel: Gauß\n1. Fluss\n2. Divergenz").unwrap();
        let b = plan::beginne(&v, &wunsch, &plan, Local::now().fixed_offset()).unwrap();
        let kontext = FreiKontext {
            ansicht: "whiteboard".into(),
            brett: Some(BrettSicht {
                id: b.kopf.id.clone(),
                schritt: None,
                schritte: 0,
                kisten: Default::default(),
            }),
            ..FreiKontext::default()
        };
        (dir, v, b.kopf.id, kontext)
    }

    fn wb_block_anzahl(vault: &Vault, brett: &str) -> usize {
        protokoll::lesen(vault, Some(brett))
            .unwrap()
            .iter()
            .filter(|e| e.get("art").and_then(Value::as_str) == Some("wb_block"))
            .count()
    }

    #[tokio::test]
    async fn prefetch_hit_liefert_text_und_block_unter_50ms_ohne_zweiten_llm_aufruf() {
        let (_dir, vault, brett, kontext) = test_lektion();
        let tutor = TutorState::default();
        let prefetch = PrefetchState::default();
        let aufrufe = Arc::new(AtomicUsize::new(0));
        let mock = MockAnbieter {
            aufrufe: Arc::clone(&aufrufe),
            brett: brett.clone(),
            text: "Der elektrische Fluss misst die Feldlinien durch eine Fläche.".into(),
            verzoegrung: None,
        };

        let (key, auftrag) = schluessel_fuer(&vault, &tutor, &brett).unwrap().unwrap();
        fuehre_prefetch_aus(
            &mock,
            &prefetch,
            &tutor,
            &vault,
            key.clone(),
            auftrag,
            &kontext,
            "mock-modell",
            "mittel",
            "",
            false,
        )
        .await
        .unwrap();

        // Staged writes must NOT have leaked into the board log before commit!
        assert_eq!(
            wb_block_anzahl(&vault, &brett),
            0,
            "prefetch must not write wb_block before Weiter commit"
        );
        let llm_calls_nach_prefetch = aufrufe.load(Ordering::SeqCst);
        assert!(llm_calls_nach_prefetch >= 1);

        // Now simulate „Weiter“ click: hit + commit must finish in < 50 ms without another LLM call.
        let t0 = Instant::now();
        let hit = prefetch
            .hole_oder_join(&key)
            .await
            .expect("prefetch hit expected");
        assert_eq!(
            hit.gepuffert.len(),
            1,
            "prefetch must have buffered the dry-run-validated brett_block"
        );
        let ergebnis = committen(
            None,
            &vault,
            &tutor,
            &brett,
            &kontext,
            None,
            hit,
            false,
            Local::now().fixed_offset(),
        )
        .unwrap();
        let dauer = t0.elapsed();

        assert!(
            dauer.as_millis() < 50,
            "prefetch hit + commit took {} ms (must be < 50 ms)",
            dauer.as_millis()
        );
        assert_eq!(
            aufrufe.load(Ordering::SeqCst),
            llm_calls_nach_prefetch,
            "commit must not trigger a second LLM call"
        );
        assert_eq!(
            ergebnis.text,
            "Der elektrische Fluss misst die Feldlinien durch eine Fläche."
        );
        assert_eq!(
            wb_block_anzahl(&vault, &brett),
            1,
            "buffered brett_block must be committed to the board log (warnungen={:?})",
            ergebnis.warnungen
        );
    }

    #[tokio::test]
    async fn invalidierung_verwirft_prefetch_mit_null_geleakten_board_writes() {
        let (_dir, vault, brett, kontext) = test_lektion();
        let tutor = TutorState::default();
        let prefetch = PrefetchState::default();
        let aufrufe = Arc::new(AtomicUsize::new(0));
        let mock = MockAnbieter {
            aufrufe: Arc::clone(&aufrufe),
            brett: brett.clone(),
            text: "Gecachter Text".into(),
            verzoegrung: None,
        };

        let (key, auftrag) = schluessel_fuer(&vault, &tutor, &brett).unwrap().unwrap();
        fuehre_prefetch_aus(
            &mock,
            &prefetch,
            &tutor,
            &vault,
            key.clone(),
            auftrag,
            &kontext,
            "mock-modell",
            "mittel",
            "",
            false,
        )
        .await
        .unwrap();

        assert_eq!(wb_block_anzahl(&vault, &brett), 0);

        // Simulate side question / hilfe / ansatz / von_vorn invalidating the board.
        prefetch.invalidiere(&brett);
        assert!(
            prefetch.hole_oder_join(&key).await.is_none(),
            "invalidated prefetch must not be returned"
        );
        assert_eq!(
            wb_block_anzahl(&vault, &brett),
            0,
            "discarded prefetch must leave 0 leaked board writes"
        );
    }

    #[tokio::test]
    async fn in_flight_join_wartet_auf_laufenden_prefetch() {
        let (_dir, vault, brett, kontext) = test_lektion();
        let tutor = Arc::new(TutorState::default());
        let prefetch = Arc::new(PrefetchState::default());
        let aufrufe = Arc::new(AtomicUsize::new(0));
        let mock = MockAnbieter {
            aufrufe: Arc::clone(&aufrufe),
            brett: brett.clone(),
            text: "Die Divergenz beschreibt die lokale Quellstärke des elektrischen Feldes.".into(),
            verzoegrung: Some(std::time::Duration::from_millis(30)),
        };

        let (key, auftrag) = schluessel_fuer(&vault, &tutor, &brett).unwrap().unwrap();
        let pf_bg = Arc::clone(&prefetch);
        let tutor_bg = Arc::clone(&tutor);
        let vault_bg = vault.clone();
        let key_bg = key.clone();
        let kontext_bg = kontext.clone();
        let handle = tokio::spawn(async move {
            fuehre_prefetch_aus(
                &mock,
                &pf_bg,
                &tutor_bg,
                &vault_bg,
                key_bg,
                auftrag,
                &kontext_bg,
                "mock-modell",
                "mittel",
                "",
                false,
            )
            .await
            .unwrap();
        });

        // Wait until the background task has registered the in-flight slot.
        for _ in 0..50 {
            if prefetch
                .eintrag
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .is_some()
            {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
        let hit = prefetch
            .hole_oder_join(&key)
            .await
            .expect("in-flight join must yield prefetched result");
        assert_eq!(
            hit.text,
            "Die Divergenz beschreibt die lokale Quellstärke des elektrischen Feldes."
        );
        handle.await.unwrap();
    }

    #[tokio::test]
    async fn pruefungsmodus_startet_null_prefetch() {
        let (_dir, vault, brett, kontext) = test_lektion();
        // Start an active written mock exam so `pruefe_tutor_nicht_stumm` blocks.
        let teil: lern_core::altpruefung::Teilaufgabe =
            serde_json::from_value(json!({"nr": "1", "punkte": 10.0, "themen": []})).unwrap();
        let pruefung = Pruefung {
            id: Id::new(),
            titel: "Probeklausur".into(),
            fach: None,
            datum: None,
            art: PruefungArt::Pruefung,
            dauer_min: Some(60),
            max: Some(10.0),
            unberuehrt: true,
            teilaufgaben: vec![teil],
            prof: None,
            quelle: None,
            link: None,
            notenschluessel: None,
            hilfsmittel: None,
            ki: None,
            ki_bestaetigt: None,
        };
        let _ = probepruefung::starte(&vault, &pruefung, Some(60)).unwrap();

        let abo = Verbindung {
            id: "openai-abo".into(),
            name: "ChatGPT".into(),
            art: ART_OPENAI_ABO.into(),
            modelle: Modelle::default(),
            schluessel: None,
            rest: Default::default(),
        };
        assert!(
            !prefetch_erlaubt(&vault, &abo),
            "active mock exam must forbid prefetch even on flat-rate subscription"
        );

        let tutor = TutorState::default();
        let prefetch = PrefetchState::default();
        let aufrufe = Arc::new(AtomicUsize::new(0));
        let mock = MockAnbieter {
            aufrufe: Arc::clone(&aufrufe),
            brett: brett.clone(),
            text: "Darf nicht laufen".into(),
            verzoegrung: None,
        };
        let (key, auftrag) = schluessel_fuer(&vault, &tutor, &brett).unwrap().unwrap();
        fuehre_prefetch_aus(
            &mock,
            &prefetch,
            &tutor,
            &vault,
            key.clone(),
            auftrag,
            &kontext,
            "mock-modell",
            "mittel",
            "",
            false,
        )
        .await
        .unwrap();
        assert_eq!(
            aufrufe.load(Ordering::SeqCst),
            0,
            "active exam must trigger 0 LLM prefetch calls"
        );
        assert!(prefetch.hole_oder_join(&key).await.is_none());
    }

    #[test]
    fn kostenschutz_erlaubt_flatrate_und_blockt_leeres_api_budget() {
        let (_dir, vault, _brett, _kontext) = test_lektion();
        let abo = Verbindung {
            id: "openai-abo".into(),
            name: "ChatGPT".into(),
            art: ART_OPENAI_ABO.into(),
            modelle: Modelle::default(),
            schluessel: None,
            rest: Default::default(),
        };
        assert!(prefetch_erlaubt(&vault, &abo));

        let api = Verbindung {
            id: "anthropic-api".into(),
            name: "Anthropic".into(),
            art: ART_API.into(),
            modelle: Modelle::default(),
            schluessel: None,
            rest: Default::default(),
        };
        // Default budget is > PREFETCH_MIN_BUDGET_USD -> allowed.
        assert!(prefetch_erlaubt(&vault, &api));

        // Exhaust API budget below PREFETCH_MIN_BUDGET_USD -> blocked.
        lern_core::ki::setze_budget(&vault, 0.10).unwrap();
        assert!(
            !prefetch_erlaubt(&vault, &api),
            "insufficient API budget headroom must block prefetch"
        );
    }

    #[tokio::test]
    async fn zwischenfrage_im_chat_ohne_board_write_verwirft_prefetch() {
        let (_dir, vault, brett, kontext) = test_lektion();
        let tutor = TutorState::default();
        let prefetch = PrefetchState::default();
        let aufrufe = Arc::new(AtomicUsize::new(0));
        let mock = MockAnbieter {
            aufrufe: Arc::clone(&aufrufe),
            brett: brett.clone(),
            text: "Der elektrische Fluss misst die Feldlinien durch eine Fläche.".into(),
            verzoegrung: None,
        };

        let (key_vorher, auftrag) = schluessel_fuer(&vault, &tutor, &brett).unwrap().unwrap();
        fuehre_prefetch_aus(
            &mock,
            &prefetch,
            &tutor,
            &vault,
            key_vorher.clone(),
            auftrag,
            &kontext,
            "mock-modell",
            "mittel",
            "",
            false,
        )
        .await
        .unwrap();

        // Simulate a chat side-question that appends to `tutor.frei` without bumping `frei_stand`
        // or writing anything to the whiteboard log.
        let stand = tutor.frei_stand.load(Ordering::SeqCst);
        let jetzt = Local::now().fixed_offset();
        let messung = gemessen(Instant::now(), None, 0);
        merke_mit_aufruf(
            &tutor,
            &vault,
            stand,
            jetzt,
            "Was genau bedeutet das Flächennormalenvektor-Zeichen?",
            "Es zeigt senkrecht nach außen von der Fläche weg.",
            "mock-modell",
            "mittel",
            &messung,
        )
        .unwrap();

        let (key_nachher, _) = schluessel_fuer(&vault, &tutor, &brett).unwrap().unwrap();
        assert_eq!(key_nachher.frei_stand, key_vorher.frei_stand);
        assert_eq!(key_nachher.log_len, key_vorher.log_len);
        assert_eq!(key_nachher.verlauf_len, key_vorher.verlauf_len + 1);
        assert!(
            prefetch.hole_oder_join(&key_nachher).await.is_none(),
            "chat side-question without board write must invalidate stale prefetch"
        );
        assert_eq!(
            wb_block_anzahl(&vault, &brett),
            0,
            "discarded prefetch must leave 0 leaked board writes"
        );
    }
}
