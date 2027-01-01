//! The exercise as Tauri commands (0.7, K6): prepare from the sheet, Go, and at a part „Weiter“
//! (the next line), „Hilfe“, „ich brauche doch die Theorie“ and a tapped line. The window offers
//! the sheet through `tutor_lektion_start`, the dots come from `tutor_lektion_stand`.
//! The rules are in `lern_core::bretter::uebung`; a turn of the tutor is the free tutor's own
//! (`frage_runde`, not typed: an order's words force no kind), with the order the core wrote.
//! Nothing here keeps state.

use chrono::Local;
use lern_core::bretter::fachgrenze::Fachgrenze;
use lern_core::bretter::plan::{Begonnen, LektionPlan};
use lern_core::bretter::uebung::{self, UebungWunsch};
use lern_core::bretter::vorbereitung::Was;
use lern_core::gefuehrt::FreiChat;
use lern_core::Vault;
use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{Emitter, State};

use crate::tutor::{TutorState, TutorStueck};
use crate::tutor_frei::{
    frage_runde, frage_runde_mit_bildern, verlasse, whiteboard_oeffnen, FreiErgebnis, FreiKontext,
    Zweck,
};
use crate::tutor_lektion::{
    bis_frist, bis_lauf_abbruch as bis_uebung_abbruch, lauf_tutor, nimm_vorbereitung_mit,
    uebernimm_chat, vorbereiten_worker, vorbereitungs_chat, Lauf, LaufEintragGuard,
    LektionVorbereitet,
};
use crate::{aktueller_vault, AppState};

/// Inactivity limit during exercise planning when no stream heartbeat or tool call arrives (#2990, #3090).
const UEBUNG_PLANUNG_FRIST: Duration = Duration::from_secs(120);
/// Hard total cap for preparing an exercise (#2990), well below `VORBEREITEN_FRIST` (20 min).
const UEBUNG_GESAMT_FRIST: Duration = Duration::from_secs(10 * 60);
/// Margin so `theorie_nachbauen` always stops before the outer `bis_frist` and keeps the plan (#2708, #2990).
const THEORIE_PUFFER: Duration = Duration::from_secs(5);

/// Aborts a running exercise preparation (or all running ones when `vorbereitung` is `None`) via
/// the shared `LAEUFE` registry in `tutor_lektion` so it stops promptly and can restart cleanly (#2990).
#[tauri::command]
pub async fn tutor_uebung_abbrechen(vorbereitung: Option<String>) -> Result<(), String> {
    crate::tutor_lektion::lauf_abbrechen(vorbereitung.as_deref());
    Ok(())
}

fn dauer_text(frist: Duration) -> String {
    let sek = frist.as_secs().max(1);
    if sek >= 60 {
        let min = sek / 60;
        let einheit = if min == 1 { "Minute" } else { "Minuten" };
        format!("{min} {einheit}")
    } else {
        let einheit = if sek == 1 { "Sekunde" } else { "Sekunden" };
        format!("{sek} {einheit}")
    }
}

fn planung_timeout_text(frist: Duration) -> String {
    format!(
        "Die Übungsplanung ist nach {} nicht fertig geworden; ich habe abgebrochen. Bitte erneut vorbereiten.",
        dauer_text(frist)
    )
}

fn planung_stille_text(frist: Duration) -> String {
    format!(
        "Die Übungsplanung ist nach {} ohne Fortschritt nicht fertig geworden; ich habe abgebrochen. Bitte erneut vorbereiten.",
        dauer_text(frist)
    )
}

/// Writes one immediately flushed/synced diagnostic step into `.lern/app.log` so even a hard
/// native crash leaves the exact last reached preparation stage (#2627).
pub(crate) fn uebung_schritt_log(vault: &Vault, schritt: &str, detail: &str) {
    lern_core::applog::schreibe(vault, "Übung vorbereiten", &format!("{schritt}: {detail}"));
}

fn runde_ende_log<T>(vault: &Vault, ergebnis: &Result<T, String>) {
    match ergebnis {
        Ok(_) => uebung_schritt_log(vault, "runde_ok", "fertig"),
        Err(e)
            if e == crate::tutor_frei::ABGEBROCHEN
                || e.contains("nicht fertig geworden; ich habe abgebrochen") =>
        {
            uebung_schritt_log(vault, "runde_abbruch", e);
        }
        Err(e) => uebung_schritt_log(vault, "runde_fehler", e),
    }
}

/// „Los“: the core reads the sheet, the tutor prepares tasks and parts in a new, empty chat (his
/// answer streams to `kanal`), the core reads the plan out of it. Then „Bereit“.
#[tauri::command]
pub async fn tutor_uebung_vorbereiten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    wunsch: UebungWunsch,
    mut kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    vorbereitung: Option<String>,
    modell: Option<crate::verbindungen::LektionModell>,
) -> Result<LektionVorbereitet, String> {
    // T6n: his pick for this exercise goes down to the run, as the lesson's (MW1).
    kontext.modell = modell;
    let _laeuft = crate::tutor_lektion::Vorbereitung::beginnt();
    let vault = aktueller_vault(&state)?;
    lern_core::absturz::setze_breadcrumb(&vault, "uebung_vorbereiten");
    uebung_schritt_log(
        &vault,
        "vorbereiten_start",
        &format!(
            "erzeugen={} theorie_zuerst={} selbst={}",
            wunsch.erzeugen, wunsch.theorie_zuerst, wunsch.selbst
        ),
    );
    // VH2: a chat of its own, so it runs beside other preparations.
    let tutor = lauf_tutor(vorbereitung.as_deref());
    let mut lauf_guard = LaufEintragGuard::neu(vorbereitung.as_deref());
    // Subscribe before PDF work or Decision-Router so cancels arriving before `antreten()` are not lost.
    let mut tutor_abbruch = tutor.frei_abbruch.subscribe();
    // VH1: logged like a lesson's, so the list and the way back come from the core.
    let lauf = match Lauf::beginnt(&vault, vorbereitung, Was::Uebung, &wunsch) {
        Ok(l) => l,
        Err(e) => {
            uebung_schritt_log(&vault, "vorbereiten_fehler", &e);
            return Err(e);
        }
    };
    let r = Box::pin(uebung_vorbereiten(
        app,
        state,
        tutor,
        &vault,
        wunsch,
        kontext,
        kanal,
        &lauf,
        &mut tutor_abbruch,
    ))
    .await;
    if r.is_ok() {
        lauf_guard.behalten();
    }
    lauf.ende(&vault, &r);
    r
}

fn fehler_mit_grund(vault: &Vault, e: lern_core::Error, grund: Option<&str>) -> String {
    let text = e.to_string();
    if let Some(g) = grund {
        lern_core::applog::schreibe(vault, "Übung vorbereiten", &format!("{text} ({g})"));
        format!("{text} ({g})")
    } else {
        lern_core::applog::schreibe(vault, "Übung vorbereiten", &text);
        text
    }
}

/// A tools-only turn can finish after reading the sheet. Ask for the plan once in
/// the same chat, with the original sources and task selection still in context.
/// If only the prepared `loesung` block fails validation, ask once for a targeted fix
/// before discarding the preparation (including any built theory tiles).
async fn vorbereitungsrunde<F: Future<Output = Result<FreiErgebnis, String>>>(
    vault: &Vault,
    wunsch: &UebungWunsch,
    auftrag: String,
    frage: impl Fn(String) -> F,
) -> Result<(FreiErgebnis, LektionPlan), String> {
    let leer = |r: &FreiErgebnis| matches!(r.text.trim(), "" | lern_ki_http::FREI_OHNE_ANTWORT);
    let mut antwort = frage(auftrag).await?;
    let mut grund = antwort.stop_grund.clone();
    if leer(&antwort) {
        antwort = frage(
            "Gib jetzt den Übungsplan zum gelesenen Blatt im angeforderten Format als reinen Text aus."
                .into(),
        )
        .await?;
        grund = antwort.stop_grund.clone().or(grund);
        if leer(&antwort) {
            if let Some(g) = grund.as_deref() {
                lern_core::applog::schreibe(vault, "Übung vorbereiten", g);
                return Err(format!(
                    "Der Tutor hat auch beim zweiten Versuch keinen Übungsplan geliefert ({g}). Bitte erneut vorbereiten."
                ));
            }
            return Err("Der Tutor hat auch beim zweiten Versuch keinen Übungsplan geliefert. Bitte erneut vorbereiten.".into());
        }
    }
    let plan = match uebung::plan_fuer(vault, wunsch, &antwort.text) {
        Ok(plan) => plan,
        Err(erstfehler) => {
            let loesung_grund = match uebung::loesung::aus(&antwort.text) {
                Err(g) => Some(g),
                Ok(None) if wunsch.erzeugen => {
                    Some("Der ```loesung … ```-Block fehlt für die erzeugten Aufgaben.".into())
                }
                _ => None,
            };
            match loesung_grund {
                Some(loesung_fehler)
                    if uebung::plan_aus(&uebung::loesung::ohne(&antwort.text)).is_ok() =>
                {
                    lern_core::applog::schreibe(
                        vault,
                        "Übung vorbereiten",
                        &format!("Korrekturrunde wegen Lösungsfehler: {loesung_fehler}"),
                    );
                    let nachfrage = format!(
                        "Dein vorbereiteter ```loesung … ```-Block konnte nicht übernommen werden: \
                         {loesung_fehler}\n\
                         Korrigiere nur den ```loesung … ```-Block (und gib den vollständigen \
                         nummerierten Plan samt korrigiertem ```loesung … ```-Block als Text aus). \
                         Rufe keine weiteren Werkzeuge auf und bau keine Kacheln neu."
                    );
                    let mut korrektur = frage(nachfrage).await?;
                    korrektur.kosten_usd += antwort.kosten_usd;
                    if !antwort.warnungen.is_empty() {
                        let mut warnungen = std::mem::take(&mut antwort.warnungen);
                        warnungen.extend(korrektur.warnungen);
                        korrektur.warnungen = warnungen;
                    }
                    grund = korrektur.stop_grund.clone().or(grund);
                    // A round that only repeats the plan or stays empty carries no block: starting
                    // then would drop the prepared solution sheet without a word.
                    if matches!(uebung::loesung::aus(&korrektur.text), Ok(None)) {
                        let fehler = lern_core::Error::Rejected(
                            "Der Tutor hat in der Korrekturrunde keinen gültigen Lösungsblock \
                             geliefert. Bitte noch einmal vorbereiten."
                                .into(),
                        );
                        return Err(fehler_mit_grund(vault, fehler, grund.as_deref()));
                    }
                    let plan = match uebung::plan_fuer(vault, wunsch, &korrektur.text) {
                        Ok(plan) => plan,
                        Err(_) if uebung::loesung::aus(&korrektur.text).is_ok() => {
                            let kombiniert = format!(
                                "{}\n{}",
                                uebung::loesung::ohne(&antwort.text).trim_end(),
                                korrektur.text.trim_start()
                            );
                            match uebung::plan_fuer(vault, wunsch, &kombiniert) {
                                Ok(plan) => {
                                    korrektur.text = kombiniert;
                                    plan
                                }
                                Err(e) => return Err(fehler_mit_grund(vault, e, grund.as_deref())),
                            }
                        }
                        Err(e) => return Err(fehler_mit_grund(vault, e, grund.as_deref())),
                    };
                    antwort = korrektur;
                    plan
                }
                _ => return Err(fehler_mit_grund(vault, erstfehler, grund.as_deref())),
            }
        }
    };
    Ok((antwort, plan))
}

fn fehlende_theorie_punkte(vault: &Vault, plan_id: &str, aufgaben: usize) -> Vec<usize> {
    let gebaut: std::collections::BTreeSet<usize> = lern_core::erklaer::abschnitte(vault, plan_id)
        .unwrap_or_default()
        .into_iter()
        .map(|a| a.punkt)
        .collect();
    (0..aufgaben).filter(|p| !gebaut.contains(p)).collect()
}

/// Limits of the steps „Aufgaben planen“ (#2990) and „Theorie vorbereiten“ (#2708). The
/// connections only end a silent stream, and one round may take some thirty model calls, so
/// without these the preparation ran into `UEBUNG_GESAMT_FRIST` / `VORBEREITEN_FRIST`.
#[derive(Clone, Copy)]
struct TheorieFristen {
    /// No new tile or script in the log for this long: the tutor hangs.
    stille: Duration,
    /// The whole step, however well it goes on.
    gesamt: Duration,
    /// One planning call before any theory tile arrives (#2990).
    planung: Duration,
    /// Total preparation budget used to cap `theorie_nachbauen` so it ends before `bis_frist` (#2990).
    lauf_gesamt: Duration,
}

const THEORIE_FRISTEN: TheorieFristen = TheorieFristen {
    stille: Duration::from_secs(120),
    gesamt: Duration::from_secs(8 * 60),
    planung: UEBUNG_PLANUNG_FRIST,
    lauf_gesamt: UEBUNG_GESAMT_FRIST,
};

fn theorie_restfrist(fristen: TheorieFristen, verbraucht: Duration) -> TheorieFristen {
    let puffer = THEORIE_PUFFER.min(fristen.lauf_gesamt / 5);
    let rest = fristen
        .lauf_gesamt
        .saturating_sub(verbraucht)
        .saturating_sub(puffer);
    TheorieFristen {
        gesamt: fristen.gesamt.min(rest),
        stille: fristen.stille.min(rest),
        ..fristen
    }
}

/// What the log shows of the theory of `plan_id`: tiles handed to the probe and finished sections.
fn theorie_zeilen(vault: &Vault, plan_id: &str) -> usize {
    lern_core::bretter::protokoll::lesen_ref(vault, None).map_or(0, |log| {
        log.iter()
            .filter(|e| {
                matches!(
                    e.get("art").and_then(|a| a.as_str()),
                    Some("wb_probe_bitte" | "wb_abschnitt")
                ) && e.get("plan").and_then(|p| p.as_str()) == Some(plan_id)
            })
            .count()
    })
}

async fn theorie_zeilen_async(vault: &Vault, plan_id: &str) -> usize {
    let vault = vault.clone();
    let plan_id = plan_id.to_string();
    tokio::task::spawn_blocking(move || theorie_zeilen(&vault, &plan_id))
        .await
        .unwrap_or(0)
}

/// `runde`, or why it was given up: no heartbeat/progress for `fristen.planung` or overall cap
/// `fristen.lauf_gesamt` before the first theory line (`Err((false, ..))`), or no heartbeat/tile
/// progress for `stille` / overall `gesamt` since `beginn` (`Err((true, ..))`).
async fn bis_theorie_haengt<T>(
    vault: &Vault,
    plan_id: Option<&str>,
    fristen: TheorieFristen,
    mut beginn: Option<Instant>,
    aktivitaet: Option<&AtomicU64>,
    runde: impl Future<Output = T>,
) -> Result<T, (bool, String)> {
    let mut runde = std::pin::pin!(runde);
    let takt = Duration::from_secs(1)
        .min(fristen.stille)
        .min(fristen.planung)
        .min(fristen.gesamt)
        .min(fristen.lauf_gesamt);
    let mut zeilen = match plan_id {
        Some(id) => theorie_zeilen_async(vault, id).await,
        None => 0,
    };
    let mut stand = aktivitaet.map_or(0, |a| a.load(Ordering::Relaxed));
    let planung_start = Instant::now();
    let mut zuletzt = planung_start;
    loop {
        let schlaf = match beginn {
            Some(b) => takt
                .min(fristen.gesamt.saturating_sub(b.elapsed()))
                .min(fristen.stille.saturating_sub(zuletzt.elapsed())),
            None => takt
                .min(fristen.lauf_gesamt.saturating_sub(planung_start.elapsed()))
                .min(fristen.planung.saturating_sub(zuletzt.elapsed())),
        };
        tokio::select! {
            r = &mut runde => return Ok(r),
            () = tokio::time::sleep(schlaf) => {}
        }
        if let Some(id) = plan_id {
            let neu = tokio::select! {
                r = &mut runde => return Ok(r),
                n = theorie_zeilen_async(vault, id) => n,
            };
            if neu > zeilen {
                zeilen = neu;
                zuletzt = Instant::now();
                beginn.get_or_insert(zuletzt);
            }
        }
        if let Some(a) = aktivitaet {
            let neu = a.load(Ordering::Relaxed);
            if neu != stand {
                stand = neu;
                zuletzt = Instant::now();
            }
        }
        let Some(beginn) = beginn else {
            if planung_start.elapsed() >= fristen.lauf_gesamt {
                return Err((false, planung_timeout_text(fristen.lauf_gesamt)));
            }
            if zuletzt.elapsed() >= fristen.planung {
                return Err((false, planung_stille_text(fristen.planung)));
            }
            continue;
        };
        if beginn.elapsed() >= fristen.gesamt {
            return Err((
                true,
                format!(
                    "nach {} noch nicht fertig, ich habe abgebrochen",
                    dauer_text(fristen.gesamt)
                ),
            ));
        }
        if zuletzt.elapsed() >= fristen.stille {
            return Err((
                true,
                format!(
                    "seit {} Sekunden kam nichts Neues, ich habe abgebrochen",
                    fristen.stille.as_secs()
                ),
            ));
        }
    }
}

/// The planning round (with the pages of the sheet), then the theory round (without them: plan and
/// sheet are in the chat). `frage` gets the order and whether the pictures go along.
#[allow(clippy::too_many_arguments)]
async fn plan_und_theorie<F: Future<Output = Result<FreiErgebnis, String>>>(
    vault: &Vault,
    wunsch: &UebungWunsch,
    auftrag: String,
    plan_id: Option<&str>,
    fristen: TheorieFristen,
    aktivitaet: &AtomicU64,
    on_schreiben: impl FnMut(),
    abbrechen: impl Fn(),
    frage: impl Fn(String, bool) -> F,
) -> Result<(FreiErgebnis, LektionPlan), String> {
    let lauf_beginn = Instant::now();
    let frage_planung = |a: String| async {
        let fut = frage(a, true);
        // A model that builds tiles before the plan shows him „Theorie vorbereiten“ already now.
        let planen = TheorieFristen {
            stille: fristen.gesamt,
            lauf_gesamt: fristen.lauf_gesamt.saturating_sub(lauf_beginn.elapsed()),
            ..fristen
        };
        match bis_theorie_haengt(vault, plan_id, planen, None, Some(aktivitaet), fut).await {
            Ok(r) => r,
            Err((true, grund)) => {
                abbrechen();
                uebung_schritt_log(
                    vault,
                    "theorie_abbruch",
                    &format!("Phase „Theorie vorbereiten“ vor dem Plan: {grund}"),
                );
                Err(format!(
                    "Theorie-Kacheln fehlgeschlagen: {grund}. Bitte „Theorie erneut bauen“ versuchen oder ohne Theorie starten."
                ))
            }
            Err((false, grund)) => {
                abbrechen();
                uebung_schritt_log(vault, "planung_abbruch", &grund);
                Err(grund)
            }
        }
    };
    let (mut antwort, plan) =
        Box::pin(vorbereitungsrunde(vault, wunsch, auftrag, frage_planung)).await?;
    let Some(plan_id) = plan_id else {
        return Ok((antwort, plan));
    };
    let theorie_fristen = theorie_restfrist(fristen, lauf_beginn.elapsed());
    Box::pin(theorie_nachbauen(
        vault,
        plan_id,
        &plan,
        &mut antwort,
        theorie_fristen,
        aktivitaet,
        on_schreiben,
        abbrechen,
        |a| frage(a, false),
    ))
    .await?;
    Ok((antwort, plan))
}

/// Mandatory step 2 in the same preparation chat (LV1976): when „Erst Theorie“ (`plan_id`) was
/// requested and fewer theory sections (`erklaer::abschnitte`) were built than tasks in the plan,
/// ask specifically for the missing `punkt` indices (`erklaer_bauen` + `drehbuch_schreiben`),
/// retrying remaining missing points at most once. Fails if 0 tiles were built in the end.
///
/// A round that hangs or breaks off (#2708) ends the step with what is built and a warning: the
/// plan stands, so he can start without the missing theory.
#[allow(clippy::too_many_arguments)]
async fn theorie_nachbauen<F: Future<Output = Result<FreiErgebnis, String>>>(
    vault: &Vault,
    plan_id: &str,
    plan: &LektionPlan,
    antwort: &mut FreiErgebnis,
    fristen: TheorieFristen,
    aktivitaet: &AtomicU64,
    mut on_schreiben: impl FnMut(),
    abbrechen: impl Fn(),
    frage: impl Fn(String) -> F,
) -> Result<(), String> {
    let anzahl = plan.schritte.len();
    if anzahl == 0 {
        return Ok(());
    }
    let mut fehlend = fehlende_theorie_punkte(vault, plan_id, anzahl);
    if fehlend.is_empty() {
        return Ok(());
    }
    if fristen.gesamt.is_zero() {
        let gebaut = anzahl - fehlend.len();
        let grund = "die Gesamtfrist war nach der Planung schon aufgebraucht";
        uebung_schritt_log(
            vault,
            "theorie_abbruch",
            &format!("Phase „Theorie vorbereiten“, {gebaut} von {anzahl} fertig: {grund}"),
        );
        antwort.warnungen.push(format!(
            "Theorie-Kacheln fehlgeschlagen ({gebaut} von {anzahl} fertig): {grund}. Du kannst ohne die fehlende Theorie starten oder sie erneut bauen."
        ));
        return Ok(());
    }
    on_schreiben();
    let beginn = Instant::now();
    for runde in 1..=2 {
        let punkte: String = fehlend
            .iter()
            .map(|&p| format!("- `punkt`: {p} ({})", plan.schritte[p].titel))
            .collect::<Vec<_>>()
            .join("\n");
        let auftrag = format!(
            "Plan und Lösungsblatt sind schon gespeichert – wiederhole sie nicht.\n\
             Baue jetzt noch die fehlenden Theorie-Erklärkacheln für `plan` `{plan_id}`:\n\
             {punkte}\n\
             Rufe für jeden fehlenden Punkt `erklaer_bauen` und danach `drehbuch_schreiben` \
             mit `plan` = `{plan_id}` und dem jeweiligen `punkt` auf (je Zug höchstens eine Kachel, \
             klein und schlank; nur Theorie, nichts von der Aufgabe vorrechnen)."
        );
        let ergebnis = bis_theorie_haengt(
            vault,
            Some(plan_id),
            fristen,
            Some(beginn),
            Some(aktivitaet),
            frage(auftrag),
        )
        .await;
        let grund = match ergebnis {
            Ok(Ok(nachbau)) => {
                antwort.kosten_usd += nachbau.kosten_usd;
                antwort.warnungen.extend(nachbau.warnungen);
                None
            }
            Ok(Err(e)) if e == crate::tutor_frei::ABGEBROCHEN => return Err(e),
            Ok(Err(e)) => Some(e),
            Err((_, grund)) => {
                abbrechen();
                Some(grund)
            }
        };
        fehlend = fehlende_theorie_punkte(vault, plan_id, anzahl);
        if fehlend.is_empty() {
            return Ok(());
        }
        if let Some(grund) = grund {
            let gebaut = anzahl - fehlend.len();
            uebung_schritt_log(
                vault,
                "theorie_abbruch",
                &format!("Phase „Theorie vorbereiten“, Runde {runde}, {gebaut} von {anzahl} fertig: {grund}"),
            );
            antwort.warnungen.push(format!(
                "Theorie-Kacheln fehlgeschlagen ({gebaut} von {anzahl} fertig): {}. Du kannst ohne die fehlende Theorie starten oder sie erneut bauen.",
                grund.trim_end_matches('.')
            ));
            return Ok(());
        }
    }
    let gebaut = anzahl.saturating_sub(fehlend.len());
    if gebaut == 0 {
        let fehler = "Für „Erst Theorie“ konnten auch nach dem Nachbau keine Theorie-Kacheln erstellt werden. Bitte „Theorie erneut bauen“ versuchen.";
        lern_core::applog::schreibe(vault, "Übung vorbereiten", fehler);
        return Err(fehler.into());
    }
    antwort.warnungen.push(format!(
        "Hinweis: Für „Erst Theorie“ wurden {gebaut} von {anzahl} Theorie-Kacheln erstellt – fehlende Theorie wird beim Start direkt mit dem Tutor nachgeholt."
    ));
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn uebung_vorbereiten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: Arc<TutorState>,
    vault: &Vault,
    wunsch: UebungWunsch,
    mut kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    lauf: &Lauf,
    tutor_abbruch: &mut tokio::sync::watch::Receiver<()>,
) -> Result<LektionVorbereitet, String> {
    let intern_abbruch = AtomicBool::new(false);
    let _ = kanal.send(TutorStueck {
        aktion: Some("Blatt lesen".into()),
        ..TutorStueck::default()
    });
    let vault_w = vault.clone();
    let wunsch_w = wunsch.clone();
    let v = match Box::pin(bis_uebung_abbruch(
        tutor_abbruch,
        &intern_abbruch,
        vorbereiten_worker("uebung-vorbereiten", move || {
            uebung::vorbereiten(&vault_w, &wunsch_w).map_err(|e| e.to_string())
        }),
    ))
    .await
    {
        Ok(v) => v,
        Err(e) => {
            if e == crate::tutor_frei::ABGEBROCHEN {
                uebung_schritt_log(vault, "runde_abbruch", &e);
            } else {
                uebung_schritt_log(vault, "vorbereiten_fehler", &e);
            }
            return Err(e);
        }
    };
    uebung_schritt_log(
        vault,
        "vorbereiten_ok",
        &format!(
            "gelesen={} bilder={} plan={}",
            v.gelesen.len(),
            v.bilder.len(),
            v.plan.is_some()
        ),
    );
    for g in &v.gelesen {
        lauf.gelesen(vault, g);
        let _ = kanal.send(TutorStueck {
            gelesen: Some(g.clone()),
            ..TutorStueck::default()
        });
    }
    for aktion in crate::tutor_lektion::assembler_live_aktionen(
        vault,
        v.cortex.as_deref(),
        &v.gelesen,
        v.bilder.len(),
    ) {
        let _ = kanal.send(TutorStueck {
            aktion: Some(aktion),
            ..TutorStueck::default()
        });
    }
    kontext.grenze = Some(Box::new(Fachgrenze::fuer_vorbereitung(
        vault,
        v.cortex.as_deref(),
        kontext.fach.as_deref(),
        std::slice::from_ref(&wunsch.blatt),
        "",
    )));
    lauf.planen(vault, v.plan.as_deref());
    let _ = kanal.send(TutorStueck {
        aktion: Some("Aufgaben planen".into()),
        ..TutorStueck::default()
    });
    // Preparing draws nothing: no board in sight for this turn.
    kontext.brett = None;
    // UE3: when „Erst Theorie“ is chosen, the tutor builds theory explanation tiles (`erklaer_bauen`)
    // that the app must probe live during preparation, just like a lesson (H5).
    let _wache = if v.plan.is_some() {
        let ordner = vault.path(lern_core::bretter::protokoll::ORDNER);
        let handle = app.clone();
        match std::fs::create_dir_all(&ordner).and_then(|()| {
            lern_core::sync::AenderungsWache::start(&ordner, move || {
                let _ = handle.emit(crate::brett::VERLAUF_EREIGNIS, ());
            })
            .map_err(std::io::Error::other)
        }) {
            Ok(wache) => {
                uebung_schritt_log(vault, "wache_start", "aktiv");
                Some(wache)
            }
            Err(e) => {
                uebung_schritt_log(vault, "wache_fehler", &e.to_string());
                None
            }
        }
    } else {
        uebung_schritt_log(vault, "wache_start", "uebersprungen");
        None
    };
    let bilder = v.bilder;
    let frage = |auftrag: String, mit_bildern: bool| {
        Box::pin(frage_runde_mit_bildern(
            app.clone(),
            state.clone(),
            &tutor,
            auftrag,
            kontext.clone(),
            kanal.clone(),
            false,
            Zweck::Vorbereiten,
            if mit_bildern {
                bilder.clone()
            } else {
                Vec::new()
            },
        ))
    };
    uebung_schritt_log(
        vault,
        "runde_start",
        &format!("auftrag_bytes={}", v.auftrag.len()),
    );
    let abbrechen_intern = || {
        intern_abbruch.store(true, Ordering::SeqCst);
        tutor.frei_abbrechen();
    };
    let runde = plan_und_theorie(
        vault,
        &wunsch,
        v.auftrag,
        v.plan.as_deref(),
        THEORIE_FRISTEN,
        &tutor.aktivitaet,
        || {
            uebung_schritt_log(vault, "theorie_start", "Plan steht");
            lauf.schreiben(vault);
            let _ = kanal.send(TutorStueck {
                aktion: Some("Theorie vorbereiten".into()),
                ..TutorStueck::default()
            });
        },
        abbrechen_intern,
        frage,
    );
    let ergebnis = Box::pin(bis_uebung_abbruch(
        tutor_abbruch,
        &intern_abbruch,
        bis_frist(UEBUNG_GESAMT_FRIST, Box::pin(runde), abbrechen_intern),
    ))
    .await;
    if matches!(&ergebnis, Err(e) if e == crate::tutor_frei::ABGEBROCHEN) {
        tutor.frei_abbrechen();
    }
    runde_ende_log(vault, &ergebnis);
    let (antwort, plan) = ergebnis?;
    Ok(LektionVorbereitet {
        plan,
        gelesen: v.gelesen,
        antwort,
        chat: vorbereitungs_chat(&tutor),
        abschnitte: v.plan,
    })
}

/// „Go“: always a new whiteboard with the plan, opened, its chat the one of the preparation, so
/// the sheet read there (data, hints) reaches the exercise. The first `tutor_uebung_weiter`
/// starts the first part.
#[tauri::command]
pub async fn tutor_uebung_go(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    wunsch: UebungWunsch,
    plan: LektionPlan,
    chat: Option<String>,
    vorbereitung: Option<String>,
) -> Result<Begonnen, String> {
    let vault = aktueller_vault(&state)?;
    let belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let seit = Local::now().fixed_offset();
    let b = uebung::beginne(&vault, &wunsch, &plan, seit).map_err(|e| e.to_string())?;
    state.prefetch.invalidiere(&b.kopf.id);
    uebernimm_chat(&tutor, &vault, vorbereitung.as_deref(), chat.as_deref())?;
    if !nimm_vorbereitung_mit(&tutor, &vault, &b.kopf.id, chat.as_deref(), seit)? {
        drop(belegt);
        whiteboard_oeffnen(state, tutor, b.kopf.id.clone()).await?;
    }
    crate::tutor_lektion::lauf_weg(&vault, vorbereitung.as_deref());
    Ok(b)
}

/// UE3: starts the prepared theory section (`wb_abschnitt`) of the current task when „Erst
/// Theorie“ was chosen, laying the prepared `tafel` left of the task's solution sheet.
#[tauri::command]
pub async fn tutor_uebung_theorie_abschnitt(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Option<usize>, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    uebung::vorbereitete_theorie(&vault, &brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// „Weiter“ = „das habe ich gerechnet“: the next line, or the next part once one is solved.
#[tauri::command]
pub async fn tutor_uebung_weiter(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag =
        uebung::weiter(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Hilfe“: a hint the first time, what to put in the second. Before his start (0.8 K2) it is
/// „Weiß nicht“ / „Noch nicht“: the next stage of the help ladder.
#[tauri::command]
pub async fn tutor_uebung_hilfe(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let auftrag =
        uebung::hilfe(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// A stage of help he picks from the menu at „Hilfe“ (0.8.21, A2a, test point 12): 1 the
/// script, 2 the theory of the whole task, 3 a leading question, 4 the first step. The core
/// refuses it once his start stands.
#[tauri::command]
pub async fn tutor_uebung_hilfe_waehlen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    stufe: u64,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let auftrag = uebung::hilfe_waehlen(&vault, &brett, stufe, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Zeitdruck“ (0.8.21, A2a, test point 16): the whole solution of the task at once, without a
/// question; the core counts it `gezeigt` and goes on at the next task.
#[tauri::command]
pub async fn tutor_uebung_zeitdruck(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    mut kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let auftrag = uebung::zeitdruck(&vault, &brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    // `uebung::zeitdruck` advances `wb_schritt` to the next sub-task before `frage_runde` runs.
    kontext.loesung_freigegeben = true;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Ich erkläre den Schritt selbst“ (0.8.21, A2b, test point 14): the tutor listens to him explain the part just
/// done, asks after and corrects at the end; he logs the verdict with `uebung_erklaeren`.
#[tauri::command]
pub async fn tutor_uebung_erklaeren(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let auftrag = uebung::erklaeren_auftrag(&vault, &brett).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Überspringen“ at „Ich erkläre den Schritt selbst“ (test point 15): counted, no turn of the tutor, no word.
#[tauri::command]
pub async fn tutor_uebung_erklaeren_ueberspringen(
    state: State<'_, AppState>,
    brett: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    uebung::erklaeren(
        &vault,
        &brett,
        "uebersprungen",
        &[],
        Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

/// „Ich brauche doch die Theorie“: theory, then back to the same part.
#[tauri::command]
pub async fn tutor_uebung_theorie(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let auftrag =
        uebung::theorie(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// 0.8 K2: „Ansatz sagen“, his start in one sentence (dictated or typed). The tutor judges it
/// and calls `ansatz_bewerten`; „Weiß nicht“ and „Noch nicht“ are `tutor_uebung_hilfe`.
#[tauri::command]
pub async fn tutor_uebung_ansatz(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    satz: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let auftrag = uebung::ansatz_sagen(&vault, &brett, &satz).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// 0.8 K2: „Überspringen“ at „Wie fängst du an?“: counted, and the first line comes as in 0.7.
#[tauri::command]
pub async fn tutor_uebung_ueberspringen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let auftrag = uebung::ansatz_ueberspringen(&vault, &brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// A line of the solution tapped (`zeile` from 0 in the `rechnung` `kachel`): smaller steps.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn tutor_uebung_zeile(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kachel: String,
    zeile: usize,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let auftrag = uebung::angetippt(&vault, &brett, &kachel, zeile, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „ich rechne selbst“ / „nur zeigen“ at the solution tile, during the exercise (K6b): the next
/// order follows it. No turn of the tutor: the switch only changes what the next one asks.
#[tauri::command]
pub async fn tutor_uebung_selbst(
    state: State<'_, AppState>,
    brett: String,
    selbst: bool,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    uebung::selbst_setzen(&vault, &brett, selbst, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

fn uebung_von_vorn_mit(vault: &Vault, tutor: &TutorState, brett: &str) -> Result<String, String> {
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let plan =
        uebung::von_vorn(vault, brett, Local::now().fixed_offset()).map_err(|e| e.to_string())?;
    verlasse(tutor, vault)?;
    *tutor.frei.lock().unwrap_or_else(|e| e.into_inner()) = FreiChat::leer_zum_brett(brett);
    // Invalidate any reader that raced after `verlasse` and clear stale pending proposals.
    tutor.frei_stand.fetch_add(1, Ordering::SeqCst);
    tutor
        .wartend
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clear();
    Ok(plan)
}

/// „Von vorn“ (UE7): the exercise starts again at its first part. The core writes the plan once
/// more under a new ID (the old run stays in the log); the tutor's talk of this board is left
/// as it is in the log and a new, empty one takes its place. The app clears the board (WB1).
/// No turn of the tutor: the first „Weiter“ begins the first part again.
#[tauri::command]
pub async fn tutor_uebung_von_vorn(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    uebung_von_vorn_mit(&vault, &tutor, &brett)
}

/// The exercise the tutor started in the chat (0.7, A8), for the window: the last
/// `wb_uebung_start` with no exercise begun after it. The app hears of it through the event of
/// the log (`brett::VERLAUF_EREIGNIS`), as of the lesson's (`tutor_lektion_im_chat`).
#[tauri::command]
pub async fn tutor_uebung_im_chat(
    state: State<'_, AppState>,
) -> Result<Option<uebung::UebungImChat>, String> {
    let vault = aktueller_vault(&state)?;
    uebung::uebung_im_chat(&vault).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::{dateien, Vault};

    /// Review #593, second round, finding 1: an order of the exercise forces no kind, even when
    /// its words (the part's title) would name one. Same seam as the lesson's (#566).
    #[test]
    fn an_order_of_the_exercise_forces_no_kind() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::write(drive.path().join("Blatt 5.pdf"), "%PDF").unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, vid).unwrap();
        let blatt = dateien::dateien(&v, vid).unwrap()[0].kennung.to_string();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": blatt, "theorie_zuerst": false, "selbst": true}))
        .unwrap();
        let plan = uebung::plan_aus("Titel: Blatt 5\n1. Aufgabe 1: Berechne ΔS").unwrap();
        let jetzt = Local::now().fixed_offset();
        let b = uebung::beginne(&v, &wunsch, &plan, jetzt).unwrap();
        uebung::weiter(&v, &b.kopf.id, jetzt).unwrap();
        // Past „Wie fängst du an?“ (0.8 K2), theory is the short lesson (UE5): a kind, unforced.
        uebung::ansatz_ueberspringen(&v, &b.kopf.id, jetzt).unwrap();
        let auftrag = uebung::theorie(&v, &b.kopf.id, jetzt).unwrap();
        assert!(
            lern_core::bretter::arten::aus_auftrag(&auftrag).is_some(),
            "{auftrag}"
        );
        assert_eq!(crate::tutor_frei::getippt(&auftrag, false), "");
    }

    #[tokio::test]
    async fn empty_tutor_result_retries_once_and_reads_the_selected_task() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "blatt", "aufgaben": [2], "theorie_zuerst": false, "selbst": true
        }))
        .unwrap();
        for zweite in [
            "Titel: Blatt 5\n1. Aufgabe 1: Skizzieren\n2. Aufgabe 2: Rechnen",
            "  ",
        ] {
            let texte =
                std::cell::RefCell::new([lern_ki_http::FREI_OHNE_ANTWORT, zweite].into_iter());
            let ergebnis = vorbereitungsrunde(&vault, &wunsch, "Blatt lesen".into(), |_| {
                std::future::ready(Ok(FreiErgebnis {
                    text: texte.borrow_mut().next().unwrap().into(),
                    abgelehnt: false,
                    kosten_usd: 0.,
                    warnungen: vec![],
                    karten: vec![],
                    vorhaben: vec![],
                    meldung: lern_core::modellmeldung::melde("", "", None),
                    stop_grund: Some("stop_reason: max_tokens; 2 Runden".into()),
                }))
            })
            .await;
            assert!(texte.borrow_mut().next().is_none());
            if zweite.trim().is_empty() {
                let err = ergebnis.unwrap_err();
                assert!(err.contains("zweiten Versuch"), "{err}");
                assert!(err.contains("max_tokens"), "{err}");
            } else {
                let (_, plan) = ergebnis.unwrap();
                assert_eq!(plan.schritte.len(), 1);
                assert!(plan.schritte[0].titel.contains("Aufgabe 2"));
            }
        }
    }

    #[tokio::test]
    async fn invalid_solution_triggers_one_targeted_correction_round_and_logs_reason() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "blatt", "theorie_zuerst": true, "selbst": true
        }))
        .unwrap();
        let kaputte_erste = "Titel: Blatt 3\n1. Aufgabe 1: Ideales Gas\n\
            ```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
            \"art\": \"schritt\", \"titel\": \"Druck\", \"zeilen\": [{\"art\": \"ergebnis\", \
            \"formel\": \"p = NkT/V\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}]}\n```";
        let nur_korrigierte_loesung = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
            \"art\": \"schritt\", \"titel\": \"Druck\", \"zeilen\": [{\"art\": \"ergebnis\", \
            \"formel\": \"$p = Nk_B T / V$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}]}\n```";

        let auftraege = std::cell::RefCell::new(Vec::<String>::new());
        let texte = std::cell::RefCell::new([kaputte_erste, nur_korrigierte_loesung].into_iter());
        let (_, plan) = vorbereitungsrunde(&vault, &wunsch, "Blatt lesen".into(), |auftrag| {
            auftraege.borrow_mut().push(auftrag);
            std::future::ready(Ok(FreiErgebnis {
                text: texte.borrow_mut().next().unwrap().into(),
                abgelehnt: false,
                kosten_usd: 0.,
                warnungen: vec![],
                karten: vec![],
                vorhaben: vec![],
                meldung: lern_core::modellmeldung::melde("", "", None),
                stop_grund: None,
            }))
        })
        .await
        .unwrap();
        assert_eq!(auftraege.borrow().len(), 2);
        assert!(
            auftraege.borrow()[1].contains("genau eine Formel")
                && auftraege.borrow()[1].contains("Aufgabe 1"),
            "{}",
            auftraege.borrow()[1]
        );
        assert_eq!(plan.schritte.len(), 1);
        assert_eq!(plan.loesung.as_ref().unwrap().abschnitte.len(), 1);

        // If the correction round also fails, the exact validation reason is logged and returned.
        let texte_kaputt = std::cell::RefCell::new([kaputte_erste, kaputte_erste].into_iter());
        let err = vorbereitungsrunde(&vault, &wunsch, "Blatt lesen".into(), |_| {
            std::future::ready(Ok(FreiErgebnis {
                text: texte_kaputt.borrow_mut().next().unwrap().into(),
                abgelehnt: false,
                kosten_usd: 0.,
                warnungen: vec![],
                karten: vec![],
                vorhaben: vec![],
                meldung: lern_core::modellmeldung::melde("", "", None),
                stop_grund: None,
            }))
        })
        .await
        .unwrap_err();
        assert!(
            err.contains("Aufgabe 1") && err.contains("genau eine Formel"),
            "{err}"
        );
        let log = lern_core::applog::letzte(&vault, 10);
        assert!(
            log.iter()
                .any(|z| z.contains("Übung vorbereiten") && z.contains("genau eine Formel")),
            "{log:?}"
        );
    }

    /// Review #401, finding 1: a correction round that only repeats the plan or stays empty
    /// carries no solution block; it must fail instead of starting without the prepared sheet.
    #[tokio::test]
    async fn correction_round_without_a_solution_block_fails() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "blatt", "theorie_zuerst": true, "selbst": true
        }))
        .unwrap();
        let kaputte_erste = "Titel: Blatt 3\n1. Aufgabe 1: Ideales Gas\n\
            ```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
            \"art\": \"schritt\", \"titel\": \"Druck\", \"zeilen\": [{\"art\": \"ergebnis\", \
            \"formel\": \"p = NkT/V\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}]}\n```";
        for zweite in ["Titel: Blatt 3\n1. Aufgabe 1: Ideales Gas", ""] {
            let texte = std::cell::RefCell::new([kaputte_erste, zweite].into_iter());
            let err = vorbereitungsrunde(&vault, &wunsch, "Blatt lesen".into(), |_| {
                std::future::ready(Ok(FreiErgebnis {
                    text: texte.borrow_mut().next().unwrap().into(),
                    abgelehnt: false,
                    kosten_usd: 0.,
                    warnungen: vec![],
                    karten: vec![],
                    vorhaben: vec![],
                    meldung: lern_core::modellmeldung::melde("", "", None),
                    stop_grund: None,
                }))
            })
            .await
            .unwrap_err();
            assert!(err.contains("Lösungsblock"), "{zweite:?}: {err}");
        }
    }

    fn lege_theorie_abschnitt(vault: &Vault, plan_id: &str, punkt: usize) {
        let jetzt = Local::now().fixed_offset();
        let neu = lern_core::tafeln::neu(
            vault,
            &format!("Theorie {punkt}"),
            lern_core::tafeln::Quelle::Geruest(
                r#"<div data-schritt="1" data-teil="t0">Theorie</div>"#,
            ),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = lern_core::tafeln::schreiben(vault, &neu).unwrap().id;
        lern_core::bretter::protokoll::schreibe(
            vault,
            serde_json::json!({
                "art": "wb_abschnitt",
                "plan": plan_id,
                "punkt": punkt,
                "tafel": tafel,
                "drehbuch": [{"satz": "Start.", "befehle": [{"schritt": 1}]}],
                "fragen": [{"text": "Frage?", "optionen": [{"text": "A"}, {"text": "B"}], "richtig": [0]}],
                "formeln": []
            })
            .as_object()
            .unwrap()
            .clone(),
            jetzt,
        )
        .unwrap();
    }

    fn vier_aufgaben_plan() -> LektionPlan {
        uebung::plan_aus(
            "Titel: Blatt 4\n\
             1. Aufgabe 1: Kraft\n\
             2. Aufgabe 2: Energie\n\
             3. Aufgabe 3: Impuls\n\
             4. Aufgabe 4: Drehimpuls",
        )
        .unwrap()
    }

    fn leeres_ergebnis(kosten_usd: f64) -> FreiErgebnis {
        FreiErgebnis {
            text: String::new(),
            abgelehnt: false,
            kosten_usd,
            warnungen: vec![],
            karten: vec![],
            vorhaben: vec![],
            meldung: lern_core::modellmeldung::melde("", "", None),
            stop_grund: None,
        }
    }

    /// LV1976: a 4-task exercise with `theorie_zuerst: true` where round 1 built 0 theory tiles
    /// must immediately run a targeted step-2 round in the same chat for `punkt = 0..4`.
    #[tokio::test]
    async fn theory_first_with_zero_tiles_triggers_followup_round_and_succeeds_when_built() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = vier_aufgaben_plan();
        let plan_id = lern_core::Id::new().to_string();
        let mut antwort = leeres_ergebnis(0.05);
        let mut schreiben_aufrufe = 0usize;
        let auftraege = std::cell::RefCell::new(Vec::<String>::new());

        theorie_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            THEORIE_FRISTEN,
            &AtomicU64::new(0),
            || schreiben_aufrufe += 1,
            || {},
            |auftrag| {
                auftraege.borrow_mut().push(auftrag);
                for p in 0..4 {
                    lege_theorie_abschnitt(&vault, &plan_id, p);
                }
                std::future::ready(Ok(leeres_ergebnis(0.03)))
            },
        )
        .await
        .unwrap();

        assert_eq!(schreiben_aufrufe, 1);
        assert_eq!(auftraege.borrow().len(), 1);
        let prompt = &auftraege.borrow()[0];
        assert!(prompt.contains(&plan_id), "{prompt}");
        assert!(prompt.contains("erklaer_bauen"), "{prompt}");
        assert!(prompt.contains("drehbuch_schreiben"), "{prompt}");
        for p in 0..4 {
            assert!(prompt.contains(&format!("`punkt`: {p}")), "{prompt}");
        }
        assert!((antwort.kosten_usd - 0.08).abs() < 1e-9);
        assert!(antwort.warnungen.is_empty(), "{:?}", antwort.warnungen);
    }

    /// LV1976: if follow-up round 1 builds only a subset, retry at most once for the remaining
    /// missing points only, then stop.
    #[tokio::test]
    async fn theory_first_retries_only_remaining_missing_points_at_most_once() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = vier_aufgaben_plan();
        let plan_id = lern_core::Id::new().to_string();
        let mut antwort = leeres_ergebnis(0.05);
        let auftraege = std::cell::RefCell::new(Vec::<String>::new());

        theorie_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            THEORIE_FRISTEN,
            &AtomicU64::new(0),
            || {},
            || {},
            |auftrag| {
                let runde = auftraege.borrow().len();
                auftraege.borrow_mut().push(auftrag);
                if runde == 0 {
                    lege_theorie_abschnitt(&vault, &plan_id, 0);
                    lege_theorie_abschnitt(&vault, &plan_id, 1);
                } else if runde == 1 {
                    lege_theorie_abschnitt(&vault, &plan_id, 2);
                }
                std::future::ready(Ok(leeres_ergebnis(0.02)))
            },
        )
        .await
        .unwrap();

        assert_eq!(auftraege.borrow().len(), 2);
        let zweite = &auftraege.borrow()[1];
        assert!(!zweite.contains("`punkt`: 0"), "{zweite}");
        assert!(!zweite.contains("`punkt`: 1"), "{zweite}");
        assert!(zweite.contains("`punkt`: 2"), "{zweite}");
        assert!(zweite.contains("`punkt`: 3"), "{zweite}");
        assert!(
            antwort.warnungen.iter().any(|w| w.contains("3 von 4")),
            "{:?}",
            antwort.warnungen
        );
    }

    /// LV1976: if 0 theory tiles were built even after the follow-up rounds, fail instead of
    /// reporting a false green ready state.
    #[tokio::test]
    async fn theory_first_fails_when_zero_tiles_built_after_followups() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = vier_aufgaben_plan();
        let plan_id = lern_core::Id::new().to_string();
        let mut antwort = leeres_ergebnis(0.05);
        let aufrufe = std::cell::Cell::new(0usize);

        let err = theorie_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            THEORIE_FRISTEN,
            &AtomicU64::new(0),
            || {},
            || {},
            |_| {
                aufrufe.set(aufrufe.get() + 1);
                std::future::ready(Ok(leeres_ergebnis(0.01)))
            },
        )
        .await
        .unwrap_err();

        assert_eq!(aufrufe.get(), 2);
        assert!(
            err.contains("Theorie-Kacheln") && err.contains("Theorie erneut bauen"),
            "{err}"
        );
        let log = lern_core::applog::letzte(&vault, 5);
        assert!(
            log.iter()
                .any(|z| z.contains("Übung vorbereiten") && z.contains("Theorie-Kacheln")),
            "{log:?}"
        );
    }

    const KURZ: TheorieFristen = TheorieFristen {
        stille: Duration::from_millis(80),
        gesamt: Duration::from_secs(20),
        planung: Duration::from_secs(20),
        lauf_gesamt: Duration::from_secs(40),
    };

    fn text_ergebnis(text: &str) -> FreiErgebnis {
        FreiErgebnis {
            text: text.into(),
            ..leeres_ergebnis(0.)
        }
    }

    /// A vault with one real exercise PDF and the wish „Erst Theorie“ for it.
    fn blatt_mit_theorie() -> (tempfile::TempDir, tempfile::TempDir, Vault, UebungWunsch) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::write(
            drive.path().join("Blatt 5.pdf"),
            lern_core::testvault::pdf_mit_zeilen(&[vec![
                (72., 760., 18., "Aufgabe 1: Kraft"),
                (72., 700., 18., "Aufgabe 2: Energie"),
            ]]),
        )
        .unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, vid).unwrap();
        let blatt = dateien::dateien(&v, vid).unwrap()[0].kennung.to_string();
        let wunsch = serde_json::from_value(serde_json::json!({
            "blatt": blatt, "theorie_zuerst": true, "selbst": true}))
        .unwrap();
        (dir, drive, v, wunsch)
    }

    fn zeilen(
        v: &Vault,
        id: &str,
    ) -> Vec<(String, lern_core::bretter::vorbereitung::SchrittStand)> {
        lern_core::bretter::vorbereitung::stand(v, id, crate::tutor_lektion::prozess())
            .unwrap()
            .unwrap()
            .zeilen
            .into_iter()
            .map(|z| (z.text, z.stand))
            .collect()
    }

    const PLAN_ZWEI: &str = "Titel: Blatt 5\n1. Aufgabe 1: Kraft\n2. Aufgabe 2: Energie";

    /// #2708: the whole way from the PDF to the running exercise, step by step as the window
    /// shows it; the pages go along with the plan only, never with the theory.
    #[tokio::test]
    async fn exercise_from_pdf_runs_through_plan_and_theory_to_the_started_board() {
        use lern_core::bretter::vorbereitung::SchrittStand::{Fertig, Laeuft};
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let id = lern_core::Id::new().to_string();
        let lauf = Lauf::beginnt(&v, Some(id.clone()), Was::Uebung, &wunsch).unwrap();
        let vb = uebung::vorbereiten(&v, &wunsch).unwrap();
        for g in &vb.gelesen {
            lauf.gelesen(&v, g);
        }
        lauf.planen(&v, vb.plan.as_deref());
        assert_eq!(zeilen(&v, &id)[0].1, Fertig);
        assert!(zeilen(&v, &id)[0].0.contains("Blatt 5.pdf"));
        assert_eq!(zeilen(&v, &id)[1].1, Laeuft);

        let plan_id = vb.plan.clone().unwrap();
        let bilder = std::cell::RefCell::new(Vec::new());
        let (antwort, plan) = plan_und_theorie(
            &v,
            &wunsch,
            vb.auftrag,
            Some(&plan_id),
            THEORIE_FRISTEN,
            &AtomicU64::new(0),
            || {
                lauf.schreiben(&v);
                let z = zeilen(&v, &id);
                assert_eq!(z[1], ("Aufgaben geplant".into(), Fertig));
                assert_eq!(z[2], ("Theorie vorbereiten".into(), Laeuft));
            },
            || panic!("nothing to abort"),
            |_, mit_bildern| {
                bilder.borrow_mut().push(mit_bildern);
                let (v, plan_id) = (&v, &plan_id);
                async move {
                    if !mit_bildern {
                        // Lines of the board carry whole seconds: not before the start of the run.
                        tokio::time::sleep(Duration::from_millis(1100)).await;
                        lege_theorie_abschnitt(v, plan_id, 0);
                        lege_theorie_abschnitt(v, plan_id, 1);
                    }
                    Ok(text_ergebnis(PLAN_ZWEI))
                }
            },
        )
        .await
        .unwrap();
        assert_eq!(*bilder.borrow(), [true, false]);
        assert!(antwort.warnungen.is_empty(), "{:?}", antwort.warnungen);
        lauf.ende(&v, &Ok::<_, String>(serde_json::json!({ "plan": plan })));
        assert_eq!(zeilen(&v, &id)[2], ("Theorie geschrieben".into(), Fertig));

        let jetzt = Local::now().fixed_offset();
        let b = uebung::beginne(&v, &wunsch, &plan, jetzt).unwrap();
        assert!(uebung::weiter(&v, &b.kopf.id, jetzt)
            .unwrap()
            .contains("Aufgabe 1"));
    }

    /// #2708: a theory call that never answers ends within its limit, is stopped, names phase and
    /// reason in the log and in the step he sees, and leaves the plan to start with.
    #[tokio::test]
    async fn hanging_theory_call_ends_in_time_and_keeps_the_plan() {
        use lern_core::bretter::vorbereitung::SchrittStand;
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let id = lern_core::Id::new().to_string();
        let lauf = Lauf::beginnt(&v, Some(id.clone()), Was::Uebung, &wunsch).unwrap();
        let plan_id = lern_core::Id::new().to_string();
        lauf.planen(&v, Some(&plan_id));
        let gestoppt = std::cell::Cell::new(0);
        let los = Instant::now();
        let (antwort, plan) = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            Some(&plan_id),
            KURZ,
            &AtomicU64::new(0),
            || lauf.schreiben(&v),
            || gestoppt.set(gestoppt.get() + 1),
            |_, planen| async move {
                if planen {
                    Ok(text_ergebnis(PLAN_ZWEI))
                } else {
                    std::future::pending().await
                }
            },
        )
        .await
        .unwrap();
        assert!(
            los.elapsed() < Duration::from_secs(5),
            "{:?}",
            los.elapsed()
        );
        assert_eq!(gestoppt.get(), 1);
        assert_eq!(plan.schritte.len(), 2);
        let log = lern_core::applog::letzte(&v, 5);
        assert!(
            log.iter().any(
                |z| z.contains("theorie_abbruch: Phase „Theorie vorbereiten“, Runde 1")
                    && z.contains("nichts Neues")
            ),
            "{log:?}"
        );
        let r = serde_json::json!({
            "plan": plan, "antwort": { "warnungen": antwort.warnungen }
        });
        lauf.ende(&v, &Ok::<_, String>(r));
        let z = &zeilen(&v, &id)[2];
        assert_eq!(z.1, SchrittStand::Fehler);
        assert!(
            z.0.contains("Theorie-Kacheln fehlgeschlagen") && z.0.contains("abgebrochen"),
            "{z:?}"
        );
    }

    /// #2708: the limit counts from the last finished tile, so slow but steady work goes on, and
    /// what was built before the hang stays.
    #[tokio::test]
    async fn steady_theory_outlives_the_silence_limit_and_a_later_hang_keeps_its_tiles() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let plan = vier_aufgaben_plan();
        let plan_id = lern_core::Id::new().to_string();
        let mut antwort = leeres_ergebnis(0.);
        let fristen = TheorieFristen {
            stille: Duration::from_secs(2),
            ..KURZ
        };
        theorie_nachbauen(
            &v,
            &plan_id,
            &plan,
            &mut antwort,
            fristen,
            &AtomicU64::new(0),
            || {},
            || {},
            |_| async {
                for p in 0..3 {
                    tokio::time::sleep(Duration::from_millis(800)).await;
                    lege_theorie_abschnitt(&v, &plan_id, p);
                }
                std::future::pending().await
            },
        )
        .await
        .unwrap();
        assert_eq!(fehlende_theorie_punkte(&v, &plan_id, 4), [3]);
        assert!(
            antwort.warnungen[0].contains("3 von 4"),
            "{:?}",
            antwort.warnungen
        );
    }

    /// #2708: a connection that breaks during the theory keeps the plan too; his own cancel ends all.
    #[tokio::test]
    async fn broken_theory_call_keeps_the_plan_but_his_cancel_ends_the_run() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let plan = vier_aufgaben_plan();
        let plan_id = lern_core::Id::new().to_string();
        for (fehler, geht) in [
            ("Keine Antwort vom Server.", true),
            (crate::tutor_frei::ABGEBROCHEN, false),
        ] {
            let mut antwort = leeres_ergebnis(0.);
            let r = theorie_nachbauen(
                &v,
                &plan_id,
                &plan,
                &mut antwort,
                KURZ,
                &AtomicU64::new(0),
                || {},
                || {},
                |_| std::future::ready(Err(fehler.to_string())),
            )
            .await;
            assert_eq!(r.is_ok(), geht, "{r:?}");
            assert_eq!(
                antwort
                    .warnungen
                    .iter()
                    .any(|w| w.contains("Keine Antwort")),
                geht
            );
        }
    }

    /// #2708: a model that builds a tile before the plan and then hangs is stopped by the theory
    /// limit; planning itself, with no tile yet, is limited by `fristen.planung` (#2990).
    #[tokio::test]
    async fn hang_after_an_early_tile_ends_the_planning_round() {
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let plan_id = lern_core::Id::new().to_string();
        let gestoppt = std::cell::Cell::new(false);
        let err = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            Some(&plan_id),
            TheorieFristen {
                gesamt: Duration::from_millis(80),
                planung: Duration::from_secs(5),
                ..KURZ
            },
            &AtomicU64::new(0),
            || {},
            || gestoppt.set(true),
            |_, _| async {
                tokio::time::sleep(Duration::from_millis(300)).await;
                lege_theorie_abschnitt(&v, &plan_id, 0);
                std::future::pending().await
            },
        )
        .await
        .unwrap_err();
        assert!(gestoppt.get());
        assert!(err.contains("Theorie-Kacheln fehlgeschlagen"), "{err}");
        assert_eq!(fehlende_theorie_punkte(&v, &plan_id, 1), [0usize; 0]);
    }

    #[tokio::test]
    async fn theory_first_skips_followup_when_all_tiles_already_built() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = vier_aufgaben_plan();
        let plan_id = lern_core::Id::new().to_string();
        for p in 0..4 {
            lege_theorie_abschnitt(&vault, &plan_id, p);
        }
        let mut antwort = leeres_ergebnis(0.05);
        let mut schreiben_aufrufe = 0usize;
        let aufrufe = std::cell::Cell::new(0usize);

        theorie_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            THEORIE_FRISTEN,
            &AtomicU64::new(0),
            || schreiben_aufrufe += 1,
            || {},
            |_| {
                aufrufe.set(aufrufe.get() + 1);
                std::future::ready(Ok(leeres_ergebnis(0.01)))
            },
        )
        .await
        .unwrap();

        assert_eq!(schreiben_aufrufe, 0);
        assert_eq!(aufrufe.get(), 0);
        assert!(antwort.warnungen.is_empty());
    }

    /// LV1974: a plain-text tutor question (even with an empty `loesung` block) must not trigger
    /// a pointless correction round and must surface the tutor's real message.
    #[tokio::test]
    async fn plain_text_question_with_empty_solution_skips_correction_round() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "blatt", "theorie_zuerst": false, "selbst": true
        }))
        .unwrap();
        let rueckfrage = "Das ist ein Skriptum ohne Aufgaben. Soll ich Aufgaben dazu erstellen?\n\
            ```loesung\n{\"sprache\": \"de\", \"abschnitte\": []}\n```";
        let aufrufe = std::cell::Cell::new(0usize);
        let err = vorbereitungsrunde(&vault, &wunsch, "Blatt lesen".into(), |_| {
            aufrufe.set(aufrufe.get() + 1);
            std::future::ready(Ok(FreiErgebnis {
                text: rueckfrage.into(),
                abgelehnt: false,
                kosten_usd: 0.,
                warnungen: vec![],
                karten: vec![],
                vorhaben: vec![],
                meldung: lern_core::modellmeldung::melde("", "", None),
                stop_grund: None,
            }))
        })
        .await
        .unwrap_err();
        assert_eq!(
            aufrufe.get(),
            1,
            "must not run a correction round on a plain question"
        );
        assert!(err.contains("Soll ich Aufgaben dazu erstellen?"), "{err}");
        assert!(
            !err.contains("keinen Abschnitt") && !err.contains("war leer"),
            "{err}"
        );
    }

    /// LV1974: when `erzeugen: true` and the first reply omits the `loesung` block, `vorbereitungsrunde`
    /// runs one targeted correction round and rejects preparation if the block still stays missing,
    /// or accepts once a valid block is supplied.
    #[tokio::test]
    async fn generated_exercise_without_solution_block_never_reaches_ready_without_block() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "skript", "theorie_zuerst": false, "selbst": true, "erzeugen": true
        }))
        .unwrap();
        let plan_ohne_block = "Titel: Übung zum Skript\n\
            1. Aufgabe 1: Ideales Gas\n\
               - a) Berechne p fuer n = 2 mol, T = 300 K, V = 0.05 m^3";

        // Case 1: tutor keeps omitting the block -> must fail (never Ok with loesung: None).
        let aufrufe_fail = std::cell::Cell::new(0usize);
        let err = vorbereitungsrunde(&vault, &wunsch, "Aufgaben erzeugen".into(), |_| {
            aufrufe_fail.set(aufrufe_fail.get() + 1);
            std::future::ready(Ok(FreiErgebnis {
                text: plan_ohne_block.into(),
                abgelehnt: false,
                kosten_usd: 0.,
                warnungen: vec![],
                karten: vec![],
                vorhaben: vec![],
                meldung: lern_core::modellmeldung::melde("", "", None),
                stop_grund: None,
            }))
        })
        .await
        .unwrap_err();
        assert_eq!(aufrufe_fail.get(), 2);
        assert!(err.contains("Lösungsblock"), "{err}");

        // Case 2: correction round supplies the missing `loesung` block -> succeeds with `loesung: Some(...)`.
        let aufrufe_ok = std::cell::Cell::new(0usize);
        let (_, plan) = vorbereitungsrunde(&vault, &wunsch, "Aufgaben erzeugen".into(), |_| {
            let n = aufrufe_ok.get();
            aufrufe_ok.set(n + 1);
            let text = if n == 0 {
                plan_ohne_block.to_string()
            } else {
                "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [\
                 {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Druck\", \"zeilen\": [\
                   {\"art\": \"ergebnis\", \"formel\": \"$p = 100\\\\,\\\\text{kPa}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
                 ]}\n```"
                .to_string()
            };
            std::future::ready(Ok(FreiErgebnis {
                text,
                abgelehnt: false,
                kosten_usd: 0.,
                warnungen: vec![],
                karten: vec![],
                vorhaben: vec![],
                meldung: lern_core::modellmeldung::melde("", "", None),
                stop_grund: None,
            }))
        })
        .await
        .unwrap();
        assert_eq!(aufrufe_ok.get(), 2);
        assert!(plan
            .loesung
            .as_ref()
            .is_some_and(|l| !l.abschnitte.is_empty()));
    }

    #[test]
    fn schritt_logging_flushes_stages_and_distinguishes_abort_from_error() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();

        uebung_schritt_log(&vault, "vorbereiten_start", "erzeugen=false theorie=true");
        uebung_schritt_log(&vault, "vorbereiten_ok", "gelesen=1 bilder=0 plan=true");
        uebung_schritt_log(&vault, "wache_start", "aktiv");
        uebung_schritt_log(&vault, "runde_start", "auftrag_bytes=120");
        uebung_schritt_log(&vault, "erster_chunk", "quelle=api");
        runde_ende_log(&vault, &Ok::<(), String>(()));
        runde_ende_log(
            &vault,
            &Err::<(), String>(crate::tutor_frei::ABGEBROCHEN.to_string()),
        );
        runde_ende_log(
            &vault,
            &Err::<(), String>(
                "Der Tutor ist nach 20 Minuten nicht fertig geworden; ich habe abgebrochen.".into(),
            ),
        );
        runde_ende_log(&vault, &Err::<(), String>("Verbindungsfehler".into()));

        let zeilen = lern_core::applog::letzte(&vault, 20);
        assert_eq!(zeilen.len(), 9, "{zeilen:?}");
        assert!(zeilen[0].contains("Übung vorbereiten: vorbereiten_start: erzeugen=false"));
        assert!(zeilen[1].contains("Übung vorbereiten: vorbereiten_ok: gelesen=1"));
        assert!(zeilen[2].contains("Übung vorbereiten: wache_start: aktiv"));
        assert!(zeilen[3].contains("Übung vorbereiten: runde_start: auftrag_bytes=120"));
        assert!(zeilen[4].contains("Übung vorbereiten: erster_chunk: quelle=api"));
        assert!(zeilen[5].contains("Übung vorbereiten: runde_ok:"));
        assert!(zeilen[6].contains("Übung vorbereiten: runde_abbruch:"));
        assert!(zeilen[7].contains("Übung vorbereiten: runde_abbruch:"));
        assert!(zeilen[8].contains("Übung vorbereiten: runde_fehler: Verbindungsfehler"));
    }

    #[test]
    fn exercise_preparation_futures_stay_small_on_stack() {
        fn dummy<T>() -> T {
            unreachable!()
        }
        fn groesse<F: Future>(_: impl FnOnce() -> F) -> usize {
            std::mem::size_of::<F>()
        }
        let max_bytes = 4096;

        let g_cmd = groesse(|| {
            tutor_uebung_vorbereiten(
                dummy(),
                dummy(),
                dummy(),
                dummy(),
                dummy(),
                dummy(),
                dummy(),
            )
        });
        let g_inner = groesse(|| {
            uebung_vorbereiten(
                dummy(),
                dummy(),
                dummy(),
                dummy(),
                dummy(),
                dummy(),
                dummy(),
                dummy(),
                dummy(),
            )
        });
        assert!(
            g_cmd <= max_bytes,
            "tutor_uebung_vorbereiten future too large for Windows stack: {g_cmd} bytes (limit {max_bytes})"
        );
        assert!(
            g_inner <= max_bytes,
            "uebung_vorbereiten future too large for Windows stack: {g_inner} bytes (limit {max_bytes})"
        );
    }

    /// #2990: reproduces the UE-10 hang where `theorie_zuerst: true` enters `plan_und_theorie`
    /// and the planning call hangs without ever writing a theory tile (`wb_probe_bitte`/`wb_abschnitt`).
    /// Must time out at `fristen.planung`, abort the call, log `planung_abbruch`, and return a clear error.
    #[tokio::test]
    async fn planning_timeout_stops_hanging_call_without_tiles_and_logs_abort() {
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let plan_id = lern_core::Id::new().to_string();
        let fristen = TheorieFristen {
            planung: Duration::from_millis(80),
            stille: Duration::from_secs(5),
            gesamt: Duration::from_secs(5),
            lauf_gesamt: Duration::from_secs(10),
        };
        let gestoppt = std::cell::Cell::new(0usize);
        let los = Instant::now();
        let err = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            Some(&plan_id),
            fristen,
            &AtomicU64::new(0),
            || {},
            || gestoppt.set(gestoppt.get() + 1),
            |_, _| std::future::pending(),
        )
        .await
        .unwrap_err();
        assert!(
            los.elapsed() < Duration::from_secs(2),
            "planning hang lasted {:?}",
            los.elapsed()
        );
        assert_eq!(gestoppt.get(), 1);
        assert!(
            err.contains("Übungsplanung")
                && err.contains("nicht fertig geworden; ich habe abgebrochen"),
            "{err}"
        );
        let log = lern_core::applog::letzte(&v, 5);
        assert!(
            log.iter()
                .any(|z| z.contains("planung_abbruch") && z.contains("Übungsplanung")),
            "{log:?}"
        );
    }

    /// #2990: without `theorie_zuerst` (`plan_id = None`), a hanging planning call must also hit
    /// the hard per-round timeout without retrying.
    #[tokio::test]
    async fn planning_timeout_without_theory_aborts_without_retry() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "blatt", "theorie_zuerst": false, "selbst": true
        }))
        .unwrap();
        let fristen = TheorieFristen {
            planung: Duration::from_millis(80),
            stille: Duration::from_secs(5),
            gesamt: Duration::from_secs(5),
            lauf_gesamt: Duration::from_secs(10),
        };
        let aufrufe = std::cell::Cell::new(0usize);
        let gestoppt = std::cell::Cell::new(0usize);
        let los = Instant::now();
        let err = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            None,
            fristen,
            &AtomicU64::new(0),
            || {},
            || gestoppt.set(gestoppt.get() + 1),
            |_, _| {
                aufrufe.set(aufrufe.get() + 1);
                std::future::pending()
            },
        )
        .await
        .unwrap_err();
        assert!(
            los.elapsed() < Duration::from_secs(2),
            "{:?}",
            los.elapsed()
        );
        assert_eq!(aufrufe.get(), 1, "must not retry after timeout");
        assert_eq!(gestoppt.get(), 1);
        assert!(
            err.contains("nicht fertig geworden; ich habe abgebrochen"),
            "{err}"
        );
        let log = lern_core::applog::letzte(&v, 5);
        assert!(log.iter().any(|z| z.contains("planung_abbruch")), "{log:?}");
    }

    /// #2990: the planning timeout applies per round so a valid empty-answer retry can finish
    /// even when the two rounds together exceed a single round's limit.
    #[tokio::test]
    async fn planning_round_retry_gets_its_own_timeout() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "blatt", "theorie_zuerst": false, "selbst": true
        }))
        .unwrap();
        let fristen = TheorieFristen {
            planung: Duration::from_millis(180),
            stille: Duration::from_secs(5),
            gesamt: Duration::from_secs(5),
            lauf_gesamt: Duration::from_secs(10),
        };
        let aufrufe = std::cell::Cell::new(0usize);
        let (_, plan) = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            None,
            fristen,
            &AtomicU64::new(0),
            || {},
            || panic!("must not abort"),
            |_, _| {
                let n = aufrufe.get();
                aufrufe.set(n + 1);
                async move {
                    tokio::time::sleep(Duration::from_millis(110)).await;
                    if n == 0 {
                        Ok(leeres_ergebnis(0.))
                    } else {
                        Ok(text_ergebnis(PLAN_ZWEI))
                    }
                }
            },
        )
        .await
        .unwrap();
        assert_eq!(aufrufe.get(), 2);
        assert_eq!(plan.schritte.len(), 2);
    }

    /// #2990: `tutor_uebung_abbrechen` stops the targeted run immediately via `LAEUFE`, leaves
    /// other runs alone, and allows restarting the same exercise wish.
    #[tokio::test]
    async fn cancel_stops_targeted_exercise_and_allows_clean_restart() {
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let id1 = lern_core::Id::new().to_string();
        let id_anderer = lern_core::Id::new().to_string();
        let tutor1 = lauf_tutor(Some(&id1));
        let tutor_anderer = lauf_tutor(Some(&id_anderer));
        let mut tutor_rx1 = tutor1.frei_abbruch.subscribe();
        let rx_anderer = tutor_anderer.frei_abbruch.subscribe();
        let intern = std::sync::atomic::AtomicBool::new(false);

        let lauf1 = Lauf::beginnt(&v, Some(id1.clone()), Was::Uebung, &wunsch).unwrap();
        let abbrechen_task = tokio::spawn({
            let id1 = id1.clone();
            async move {
                tokio::time::sleep(Duration::from_millis(40)).await;
                tutor_uebung_abbrechen(Some(id1)).await.unwrap();
            }
        });
        let r1 = bis_uebung_abbruch(
            &mut tutor_rx1,
            &intern,
            std::future::pending::<Result<(), String>>(),
        )
        .await;
        abbrechen_task.await.unwrap();
        assert!(
            !rx_anderer.has_changed().unwrap(),
            "other run must not be cancelled"
        );
        crate::tutor_lektion::lauf_beenden(&id1);
        crate::tutor_lektion::lauf_beenden(&id_anderer);
        lauf1.ende(&v, &r1);

        assert_eq!(r1.unwrap_err(), crate::tutor_frei::ABGEBROCHEN);

        // Restarting with the exact same wish must now succeed cleanly.
        let id2 = lern_core::Id::new().to_string();
        let lauf2 = Lauf::beginnt(&v, Some(id2.clone()), Was::Uebung, &wunsch).unwrap();
        lauf2.ende(
            &v,
            &Ok::<_, String>(serde_json::json!({ "plan": { "titel": "Blatt 5" } })),
        );
        let st = lern_core::bretter::vorbereitung::stand(&v, &id2, crate::tutor_lektion::prozess())
            .unwrap()
            .unwrap();
        assert_eq!(st.art, lern_core::bretter::vorbereitung::Art::Bereit);
    }

    /// #2990: an external `tutor.frei_abbrechen()` (e.g. from `tutor_vorbereitung_weg`) cancels
    /// immediately even before the LLM call subscribes, while an internal theory timeout is NOT
    /// masked as `ABGEBROCHEN`.
    #[tokio::test]
    async fn external_tutor_cancel_aborts_while_internal_timeout_keeps_its_error() {
        let tutor = Arc::new(TutorState::default());
        let mut tutor_rx = tutor.frei_abbruch.subscribe();
        let intern = std::sync::atomic::AtomicBool::new(false);

        // External cancel: fires before work completes.
        tutor.frei_abbrechen();
        let r_ext = bis_uebung_abbruch(
            &mut tutor_rx,
            &intern,
            std::future::pending::<Result<(), String>>(),
        )
        .await;
        assert_eq!(r_ext.unwrap_err(), crate::tutor_frei::ABGEBROCHEN);

        // Internal timeout: sets `intern` before `frei_abbrechen()`, so the timeout error wins.
        let intern2 = std::sync::atomic::AtomicBool::new(false);
        let r_int = bis_uebung_abbruch(&mut tutor_rx, &intern2, async {
            intern2.store(true, std::sync::atomic::Ordering::SeqCst);
            tutor.frei_abbrechen();
            tokio::time::sleep(Duration::from_millis(20)).await;
            Err::<(), String>("Theorie-Kacheln fehlgeschlagen".into())
        })
        .await;
        assert_eq!(r_int.unwrap_err(), "Theorie-Kacheln fehlgeschlagen");
    }

    /// #2990: after a long multi-round planning phase plus steady theory tiles that would outlast
    /// the total cap, `theorie_nachbauen` stops first and keeps the finished plan with a warning
    /// instead of letting `bis_frist` throw the plan away.
    #[tokio::test]
    async fn long_planning_plus_steady_theory_keeps_plan_with_warning() {
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let plan_id = lern_core::Id::new().to_string();
        let fristen = TheorieFristen {
            stille: Duration::from_millis(700),
            gesamt: Duration::from_millis(2200),
            planung: Duration::from_millis(1200),
            lauf_gesamt: Duration::from_millis(2500),
        };
        let gestoppt = std::cell::Cell::new(false);
        let runde_nr = std::cell::Cell::new(0usize);
        let aktivitaet = AtomicU64::new(0);
        let runde = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            Some(&plan_id),
            fristen,
            &aktivitaet,
            || {},
            || gestoppt.set(true),
            |_, planen| {
                let n = runde_nr.get();
                runde_nr.set(n + 1);
                let v = &v;
                let plan_id = &plan_id;
                async move {
                    if planen {
                        tokio::time::sleep(Duration::from_millis(250)).await;
                        if n == 0 {
                            Ok(leeres_ergebnis(0.))
                        } else {
                            Ok(text_ergebnis(PLAN_ZWEI))
                        }
                    } else {
                        // Steady tiles keep resetting `stille`, running past `lauf_gesamt`.
                        for _ in 0..25 {
                            tokio::time::sleep(Duration::from_millis(150)).await;
                            lege_theorie_abschnitt(v, plan_id, 0);
                        }
                        std::future::pending().await
                    }
                }
            },
        );
        let (antwort, plan) = bis_frist(fristen.lauf_gesamt, runde, || {
            panic!("outer bis_frist must not discard a finished plan")
        })
        .await
        .unwrap();
        assert!(gestoppt.get());
        assert_eq!(plan.schritte.len(), 2);
        assert!(
            antwort
                .warnungen
                .iter()
                .any(|w| w.contains("Theorie-Kacheln fehlgeschlagen") && w.contains("abgebrochen")),
            "{:?}",
            antwort.warnungen
        );
    }

    /// #2990: after a planning timeout ends run 1 with `Art::Fehler`, starting the same wish
    /// again succeeds instead of being rejected as „wird schon vorbereitet“.
    #[tokio::test]
    async fn planning_timeout_ends_run_and_allows_clean_restart_with_same_wish() {
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let id1 = lern_core::Id::new().to_string();
        let lauf1 = Lauf::beginnt(&v, Some(id1.clone()), Was::Uebung, &wunsch).unwrap();
        let fristen = TheorieFristen {
            planung: Duration::from_millis(80),
            stille: Duration::from_secs(5),
            gesamt: Duration::from_secs(5),
            lauf_gesamt: Duration::from_secs(10),
        };
        let err = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            Some(&lern_core::Id::new().to_string()),
            fristen,
            &AtomicU64::new(0),
            || {},
            || {},
            |_, _| std::future::pending(),
        )
        .await
        .unwrap_err();
        lauf1.ende(&v, &Err::<serde_json::Value, String>(err.clone()));
        let st1 =
            lern_core::bretter::vorbereitung::stand(&v, &id1, crate::tutor_lektion::prozess())
                .unwrap()
                .unwrap();
        assert_eq!(st1.art, lern_core::bretter::vorbereitung::Art::Fehler);
        assert_eq!(st1.fehler.as_deref(), Some(err.as_str()));

        let id2 = lern_core::Id::new().to_string();
        let lauf2 = Lauf::beginnt(&v, Some(id2.clone()), Was::Uebung, &wunsch).unwrap();
        let (_, plan) = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            None,
            fristen,
            &AtomicU64::new(0),
            || {},
            || {},
            |_, _| std::future::ready(Ok(text_ergebnis(PLAN_ZWEI))),
        )
        .await
        .unwrap();
        lauf2.ende(&v, &Ok::<_, String>(serde_json::json!({ "plan": plan })));
        let st2 =
            lern_core::bretter::vorbereitung::stand(&v, &id2, crate::tutor_lektion::prozess())
                .unwrap()
                .unwrap();
        assert_eq!(st2.art, lern_core::bretter::vorbereitung::Art::Bereit);
    }

    /// #3090: slow Opus+thinking planning that actively streams heartbeats past `fristen.planung`
    /// must not be aborted at the 2-minute inactivity limit (without theory).
    #[tokio::test]
    async fn planning_with_heartbeats_continues_past_silence_limit_without_theory() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "blatt", "theorie_zuerst": false, "selbst": true
        }))
        .unwrap();
        let fristen = TheorieFristen {
            planung: Duration::from_millis(120),
            stille: Duration::from_secs(5),
            gesamt: Duration::from_secs(5),
            lauf_gesamt: Duration::from_secs(2),
        };
        let aktivitaet = AtomicU64::new(0);
        let (_, plan) = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            None,
            fristen,
            &aktivitaet,
            || {},
            || panic!("active planning with heartbeats must not abort"),
            |_, _| {
                let a = &aktivitaet;
                async move {
                    for _ in 0..8 {
                        tokio::time::sleep(Duration::from_millis(30)).await;
                        a.fetch_add(1, Ordering::Relaxed);
                    }
                    Ok(text_ergebnis(PLAN_ZWEI))
                }
            },
        )
        .await
        .unwrap();
        assert_eq!(plan.schritte.len(), 2);
    }

    /// #3090: slow planning with heartbeats also finishes past `fristen.planung` when
    /// `theorie_zuerst` is enabled (`plan_id = Some(...)`), then builds the theory sections.
    #[tokio::test]
    async fn planning_with_heartbeats_continues_past_silence_limit_with_theory() {
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let plan_id = lern_core::Id::new().to_string();
        let fristen = TheorieFristen {
            planung: Duration::from_millis(120),
            stille: Duration::from_secs(5),
            gesamt: Duration::from_secs(5),
            lauf_gesamt: Duration::from_secs(2),
        };
        let aktivitaet = AtomicU64::new(0);
        let (_, plan) = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            Some(&plan_id),
            fristen,
            &aktivitaet,
            || {},
            || panic!("active planning with heartbeats must not abort"),
            |_, planen| {
                let a = &aktivitaet;
                let v = &v;
                let plan_id = &plan_id;
                async move {
                    if planen {
                        for _ in 0..8 {
                            tokio::time::sleep(Duration::from_millis(30)).await;
                            a.fetch_add(1, Ordering::Relaxed);
                        }
                        Ok(text_ergebnis(PLAN_ZWEI))
                    } else {
                        lege_theorie_abschnitt(v, plan_id, 0);
                        lege_theorie_abschnitt(v, plan_id, 1);
                        Ok(leeres_ergebnis(0.))
                    }
                }
            },
        )
        .await
        .unwrap();
        assert_eq!(plan.schritte.len(), 2);
    }

    /// #3090: even with continuous heartbeats, a runaway planning loop is capped by `lauf_gesamt`.
    #[tokio::test]
    async fn planning_with_endless_heartbeats_stops_at_total_cap() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": "blatt", "theorie_zuerst": false, "selbst": true
        }))
        .unwrap();
        let fristen = TheorieFristen {
            planung: Duration::from_millis(120),
            stille: Duration::from_secs(5),
            gesamt: Duration::from_secs(5),
            lauf_gesamt: Duration::from_millis(260),
        };
        let aktivitaet = AtomicU64::new(0);
        let gestoppt = std::cell::Cell::new(0usize);
        let los = Instant::now();
        let err = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            None,
            fristen,
            &aktivitaet,
            || {},
            || gestoppt.set(gestoppt.get() + 1),
            |_, _| {
                let a = &aktivitaet;
                async move {
                    for _ in 0..10_000 {
                        tokio::time::sleep(Duration::from_millis(25)).await;
                        a.fetch_add(1, Ordering::Relaxed);
                    }
                    Ok(leeres_ergebnis(0.))
                }
            },
        )
        .await
        .unwrap_err();
        assert!(
            los.elapsed() < Duration::from_secs(2),
            "{:?}",
            los.elapsed()
        );
        assert_eq!(gestoppt.get(), 1);
        assert!(
            err.contains("Übungsplanung")
                && err.contains("nicht fertig geworden; ich habe abgebrochen")
                && !err.contains("ohne Fortschritt"),
            "{err}"
        );
        let log = lern_core::applog::letzte(&v, 5);
        assert!(log.iter().any(|z| z.contains("planung_abbruch")), "{log:?}");
    }

    #[test]
    fn ue_gesamt_frist_stays_well_below_sixteen_minutes() {
        assert!(UEBUNG_PLANUNG_FRIST <= Duration::from_secs(120));
        assert!(UEBUNG_GESAMT_FRIST <= Duration::from_secs(10 * 60));
    }

    /// VB-08: active theory creation streaming live heartbeats must not be killed at `stille`
    /// (120 s in production) before the first tile lands in the log.
    #[tokio::test]
    async fn theory_followup_with_heartbeats_continues_past_silence_limit() {
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let plan_id = lern_core::Id::new().to_string();
        let fristen = TheorieFristen {
            stille: Duration::from_millis(120),
            gesamt: Duration::from_secs(2),
            planung: Duration::from_secs(2),
            lauf_gesamt: Duration::from_secs(4),
        };
        let aktivitaet = AtomicU64::new(0);
        let (antwort, plan) = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            Some(&plan_id),
            fristen,
            &aktivitaet,
            || {},
            || panic!("active theory creation with heartbeats must not abort"),
            |_, planen| {
                let a = &aktivitaet;
                let v = &v;
                let plan_id = &plan_id;
                async move {
                    if planen {
                        Ok(text_ergebnis(PLAN_ZWEI))
                    } else {
                        for _ in 0..8 {
                            tokio::time::sleep(Duration::from_millis(30)).await;
                            a.fetch_add(1, Ordering::Relaxed);
                        }
                        lege_theorie_abschnitt(v, plan_id, 0);
                        lege_theorie_abschnitt(v, plan_id, 1);
                        Ok(leeres_ergebnis(0.))
                    }
                }
            },
        )
        .await
        .unwrap();
        assert_eq!(plan.schritte.len(), 2);
        assert!(antwort.warnungen.is_empty(), "{:?}", antwort.warnungen);
        assert!(fehlende_theorie_punkte(&v, &plan_id, 2).is_empty());
    }

    /// VB-08: even with continuous live heartbeats during theory follow-up, a runaway build is
    /// still capped by `fristen.gesamt` and keeps the plan with a warning.
    #[tokio::test]
    async fn theory_followup_with_endless_heartbeats_stops_at_total_cap() {
        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let plan_id = lern_core::Id::new().to_string();
        let fristen = TheorieFristen {
            stille: Duration::from_millis(120),
            gesamt: Duration::from_millis(260),
            planung: Duration::from_secs(2),
            lauf_gesamt: Duration::from_secs(4),
        };
        let aktivitaet = AtomicU64::new(0);
        let gestoppt = std::cell::Cell::new(0usize);
        let los = Instant::now();
        let (antwort, plan) = plan_und_theorie(
            &v,
            &wunsch,
            "Blatt lesen".into(),
            Some(&plan_id),
            fristen,
            &aktivitaet,
            || {},
            || gestoppt.set(gestoppt.get() + 1),
            |_, planen| {
                let a = &aktivitaet;
                async move {
                    if planen {
                        Ok(text_ergebnis(PLAN_ZWEI))
                    } else {
                        for _ in 0..10_000 {
                            tokio::time::sleep(Duration::from_millis(25)).await;
                            a.fetch_add(1, Ordering::Relaxed);
                        }
                        Ok(leeres_ergebnis(0.))
                    }
                }
            },
        )
        .await
        .unwrap();
        assert!(
            los.elapsed() < Duration::from_secs(2),
            "{:?}",
            los.elapsed()
        );
        assert_eq!(gestoppt.get(), 1);
        assert_eq!(plan.schritte.len(), 2);
        assert!(
            antwort
                .warnungen
                .iter()
                .any(|w| w.contains("noch nicht fertig") && !w.contains("nichts Neues")),
            "{:?}",
            antwort.warnungen
        );
    }

    /// VB-08: once `beginn` transitions from `None` to `Some` after an early tile, live
    /// heartbeats must still keep `stille` from aborting active work.
    #[tokio::test]
    async fn early_tile_then_heartbeats_continues_past_silence_limit() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let plan_id = lern_core::Id::new().to_string();
        let fristen = TheorieFristen {
            stille: Duration::from_millis(120),
            gesamt: Duration::from_secs(2),
            planung: Duration::from_secs(2),
            lauf_gesamt: Duration::from_secs(4),
        };
        let aktivitaet = AtomicU64::new(0);
        let r = bis_theorie_haengt(
            &v,
            Some(&plan_id),
            fristen,
            None,
            Some(&aktivitaet),
            async {
                tokio::time::sleep(Duration::from_millis(40)).await;
                lege_theorie_abschnitt(&v, &plan_id, 0);
                for _ in 0..8 {
                    tokio::time::sleep(Duration::from_millis(30)).await;
                    aktivitaet.fetch_add(1, Ordering::Relaxed);
                }
                "fertig"
            },
        )
        .await;
        assert_eq!(r, Ok("fertig"));
    }

    /// VB-08: `theorie_zeilen_async` runs on Tokio's blocking pool via `protokoll::lesen_ref` and
    /// counts `wb_probe_bitte` and `wb_abschnitt` entries matching only `plan_id`.
    #[tokio::test]
    async fn theorie_zeilen_async_counts_matching_entries_via_blocking_pool() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let plan_id = lern_core::Id::new().to_string();
        let fremd_id = lern_core::Id::new().to_string();
        assert_eq!(theorie_zeilen_async(&v, &plan_id).await, 0);

        let jetzt = Local::now().fixed_offset();
        let neu = lern_core::tafeln::neu(
            &v,
            "Probe",
            lern_core::tafeln::Quelle::Geruest(
                r#"<div data-schritt="1" data-teil="t0">Probe</div>"#,
            ),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = lern_core::tafeln::schreiben(&v, &neu).unwrap().id;
        lern_core::bretter::protokoll::schreibe(
            &v,
            serde_json::json!({
                "art": "wb_probe_bitte",
                "plan": plan_id,
                "tafel": tafel,
            })
            .as_object()
            .unwrap()
            .clone(),
            jetzt,
        )
        .unwrap();
        lege_theorie_abschnitt(&v, &plan_id, 0);
        lege_theorie_abschnitt(&v, &fremd_id, 0);

        assert_eq!(theorie_zeilen_async(&v, &plan_id).await, 2);
        assert_eq!(theorie_zeilen_async(&v, &fremd_id).await, 1);
    }

    /// VB-08: `tutor_uebung_von_vorn` bumps `frei_stand`, clears pending `wartend` proposals, and
    /// replaces `tutor.frei` with a fresh board chat.
    #[test]
    fn von_vorn_invalidates_frei_stand_clears_wartend_and_resets_board_chat() {
        use lern_core::dialog::{WerkzeugAufruf, Werkzeugkasten};

        let (_d, _drive, v, wunsch) = blatt_mit_theorie();
        let plan = uebung::plan_aus(PLAN_ZWEI).unwrap();
        let jetzt = Local::now().fixed_offset();
        let b = uebung::beginne(&v, &wunsch, &plan, jetzt).unwrap();

        let tutor = TutorState::default();
        *tutor.frei.lock().unwrap() = FreiChat::leer_zum_brett(&b.kopf.id);
        let mut kasten = lern_mcp::tutor::TutorKasten::neu(
            v.clone(),
            &lern_core::skills::waehle(lern_core::skills::FREI),
            jetzt,
        )
        .unwrap();
        let aufruf = WerkzeugAufruf {
            id: "1".into(),
            name: "eingang_vorschlag".into(),
            eingabe: serde_json::json!({"titel": "Alt", "text": "Vorschlag aus altem Lauf"}),
        };
        assert!(!kasten.ausfuehren(&aufruf).fehler);
        for vorhaben in kasten.vorhaben() {
            tutor
                .wartend
                .lock()
                .unwrap()
                .insert(vorhaben.id.clone(), vorhaben.clone());
        }
        assert_eq!(tutor.wartend.lock().unwrap().len(), 1);
        let stand_vorher = tutor.frei_stand.load(Ordering::SeqCst);

        let neuer_plan = uebung_von_vorn_mit(&v, &tutor, &b.kopf.id).unwrap();
        assert!(!neuer_plan.is_empty());
        assert!(tutor.frei_stand.load(Ordering::SeqCst) > stand_vorher);
        assert!(tutor.wartend.lock().unwrap().is_empty());
        let chat = tutor.frei.lock().unwrap();
        assert_eq!(chat.brett(), Some(b.kopf.id.as_str()));
        assert!(chat.verlauf().is_empty());
    }
}
