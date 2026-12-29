//! The plan page on Home (0.8.20, S3): weeks, overview, calendar and the tutor's proposals with
//! before and after. Every number comes from `lern_core::plan`; the page only shows it, and the
//! plan changes only by the learner's click on "Übernehmen".

use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};

use chrono::{DateTime, FixedOffset, Local, NaiveDate};
use lern_core::dialog::{Bitte, Nachricht, Stop, Wahl};
use lern_core::{aufgaben_cache, heute, plan, Id, Vault};
use lern_ki_http::{bezahlt, Anbieter, NEU_ANMELDEN, OHNE_KEY};
use serde::Serialize;
use tauri::State;

use crate::{aktueller_vault, with_vault, AppState};

const WIZARD_TUTOR_MAX_TOKENS: u32 = 4096;
const WIZARD_TUTOR_SYSTEM: &str = "Du begleitest den Lernenden im Plan-Assistenten (5 Schritte). \
Du hast keine Werkzeuge und änderst nichts direkt; der Lernende prüft jeden Vorschlag vorher als Diff.\n\
Antworte kurz auf Deutsch. Wenn der Lernende Wizard-Felder ändern will, hänge genau einen Block an:\n\
```wizard-vorschlag\n\
[{\"art\":\"datum|prio|pause|budget|quelle|lernmodus|schwerpunkt|regel\",\"fachId\":\"...\",\"nachher\":\"...\"}]\n\
```\n\
Für `quelle` braucht es zusätzlich `datei`, für `schwerpunkt` `fachId` + `text`, für `regel` `cortex` + `text`.\n\
Erlaubte Werte: prio = hoch|mittel|niedrig, quelle = durcharbeiten|nachschlagen|nicht, \
lernmodus = Übungen|Altklausuren|Skript-Theorie|Mix, datum = JJJJ-MM-TT.";

#[derive(Debug, Serialize)]
pub struct PlanSeite {
    tag: NaiveDate,
    plan: Option<plan::Plan>,
    auslastung: Option<plan::PlanAuslastung>,
    fortschritt: Option<plan::PlanFortschritt>,
    /// On the last learning day of a week with work left: the rest and what to do with it.
    rest: Option<plan::WochenendeVorschlag>,
    /// Open proposals, oldest first; each carries its before and after.
    vorschlaege: Vec<plan::PlanVorschlag>,
    /// Title of every posten in the plan and in the proposals.
    titel: BTreeMap<Id, String>,
    /// Per proposal its open blocks in learning order, each with the reasons for its place.
    begruendung: BTreeMap<Id, Vec<plan::PlanBlock>>,
}

/// The plan in force on `tag`, else the next one still to come (as `plan_lesen` of the bridge).
pub(crate) fn plan_am(
    v: &lern_core::Vault,
    tag: NaiveDate,
) -> lern_core::Result<Option<plan::Plan>> {
    if let Some(p) = plan::gilt_am(v, tag)? {
        return Ok(Some(p));
    }
    Ok(plan::alle(v)?
        .0
        .into_iter()
        .map(|(_, p)| p)
        .rfind(|p| p.wochen.iter().any(|w| w.ab >= tag)))
}

pub fn seite_am(state: &AppState, tag: NaiveDate) -> Result<PlanSeite, String> {
    with_vault(state, |v| {
        let p = plan_am(v, tag)?;
        let vorschlaege = plan::offene_vorschlaege(v)?;
        let mut alle: Vec<&plan::Plan> = p.iter().collect();
        for x in &vorschlaege {
            alle.extend(x.vorher.iter());
            alle.push(&x.nachher);
        }
        let titel = plan::posten_titel_von(v, &alle)?;
        let nachher: Vec<&plan::Plan> = vorschlaege.iter().map(|x| &x.nachher).collect();
        let begruendung = vorschlaege
            .iter()
            .map(|x| x.id)
            .zip(plan::begruenden(v, &nachher, tag)?)
            .collect();
        let (auslastung, fortschritt, rest) = match &p {
            Some(p) => (
                Some(plan::auslastung(p)),
                Some(plan::fortschritt(v, p, tag)?),
                plan::wochenende_vorschlag(v, p, tag)?,
            ),
            None => (None, None, None),
        };
        Ok(PlanSeite {
            tag,
            plan: p,
            auslastung,
            fortschritt,
            rest,
            vorschlaege,
            titel,
            begruendung,
        })
    })
}

pub fn entscheiden_in(state: &AppState, id: &str, uebernehmen: bool) -> Result<(), String> {
    let id: Id = id
        .trim()
        .parse()
        .map_err(|_| format!("Ungültige Vorschlags-ID: {id}"))?;
    with_vault(state, |v| {
        if uebernehmen {
            plan::vorschlag_uebernehmen(v, id)?;
            plan::abgleich_merken(v, lerntag())
        } else {
            plan::vorschlag_lassen(v, id)
        }
    })
}

/// Turns the end-of-week option `art` ("verschieben" or "streichen") into a proposal; nothing
/// is dropped before the learner takes it. Gives the proposal's ID.
pub fn rest_vorschlagen_am(state: &AppState, tag: NaiveDate, art: &str) -> Result<String, String> {
    let fehlt = || "Für diese Woche gibt es dazu keinen Vorschlag.".to_string();
    let p = with_vault(state, |v| plan_am(v, tag))?.ok_or_else(fehlt)?;
    let rest = with_vault(state, |v| plan::wochenende_vorschlag(v, &p, tag))?.ok_or_else(fehlt)?;
    let mut eingabe = match art {
        "verschieben" => {
            let o = rest.verschieben.ok_or_else(fehlt)?;
            let mut e = plan::VorschlagEingabe::neu(o.nachher, Some("app"));
            e.grund = Some("Rest dieser Woche in die nächste verschieben".into());
            e
        }
        "streichen" => {
            let o = rest.streichen.ok_or_else(fehlt)?;
            let nachher = o.nachher.ok_or_else(fehlt)?;
            let mut e = plan::VorschlagEingabe::neu(nachher, Some("app"));
            e.grund = Some("Rest nach deiner Streichreihenfolge weglassen".into());
            e.bedacht = o
                .schritte
                .iter()
                .map(|s| format!("Deine Streichreihenfolge: {s}"))
                .collect();
            e.nachteile = o.hinweise;
            e
        }
        _ => return Err(format!("Unbekannte Art: {art}")),
    };
    eingabe
        .bedacht
        .push("Ohne deinen Klick fällt nichts weg.".into());
    with_vault(state, |v| plan::vorschlagen(v, &eingabe)).map(|x| x.id.to_string())
}

fn lerntag() -> NaiveDate {
    heute::lerntag(chrono::Local::now().fixed_offset())
}

fn id_pflicht(s: &str, was: &str) -> Result<Id, String> {
    s.trim()
        .parse()
        .map_err(|_| format!("Ungültige {was}: {s}"))
}

fn id_opt(s: Option<&str>, was: &str) -> Result<Option<Id>, String> {
    s.map(str::trim)
        .filter(|x| !x.is_empty())
        .map(|x| id_pflicht(x, was))
        .transpose()
}

fn datum_parsen(s: &str) -> Result<NaiveDate, String> {
    s.trim()
        .parse::<NaiveDate>()
        .map_err(|_| format!("Ungültiges Datum (JJJJ-MM-TT): {s}"))
}

pub fn punkt_aendern_in(
    state: &AppState,
    aenderung: &plan::PunktAenderung,
) -> Result<plan::Posten, String> {
    with_vault(state, |v| plan::punkt_aendern(v, aenderung))
}

pub fn punkt_einfuegen_in(
    state: &AppState,
    punkt: &plan::PunktEinfuegen,
) -> Result<plan::Posten, String> {
    with_vault(state, |v| plan::punkt_einfuegen(v, punkt))
}

pub fn punkt_notiz_lesen_in(
    state: &AppState,
    plan_id: Option<&str>,
    posten: &str,
) -> Result<Option<String>, String> {
    let pid = id_opt(plan_id, "Plan-ID")?;
    let posten = id_pflicht(posten, "Posten-ID")?;
    with_vault(state, |v| plan::posten_notiz_lesen(v, pid, posten))
}

pub fn punkt_notiz_schreiben_in(
    state: &AppState,
    plan_id: Option<&str>,
    posten: &str,
    text: Option<&str>,
) -> Result<Option<String>, String> {
    let pid = id_opt(plan_id, "Plan-ID")?;
    let posten = id_pflicht(posten, "Posten-ID")?;
    with_vault(state, |v| {
        plan::posten_notiz_schreiben(v, pid, posten, text)
    })
}

pub fn woche_status_setzen_am(
    state: &AppState,
    tag: NaiveDate,
    plan_id: Option<&str>,
    woche: &str,
    erledigt: bool,
) -> Result<plan::WocheFortschritt, String> {
    let pid = id_opt(plan_id, "Plan-ID")?;
    let w_tag = datum_parsen(woche)?;
    with_vault(state, |v| {
        plan::woche_status_setzen_am(v, tag, pid, w_tag, erledigt)
    })
}

pub fn woche_notiz_lesen_in(
    state: &AppState,
    plan_id: Option<&str>,
    woche: &str,
) -> Result<Option<String>, String> {
    let pid = id_opt(plan_id, "Plan-ID")?;
    let w_tag = datum_parsen(woche)?;
    with_vault(state, |v| plan::woche_notiz_lesen(v, pid, w_tag))
}

pub fn woche_notiz_schreiben_in(
    state: &AppState,
    plan_id: Option<&str>,
    woche: &str,
    text: Option<&str>,
) -> Result<Option<String>, String> {
    let pid = id_opt(plan_id, "Plan-ID")?;
    let w_tag = datum_parsen(woche)?;
    with_vault(state, |v| plan::woche_notiz_schreiben(v, pid, w_tag, text))
}

pub fn aenderungen_am(state: &AppState, tag: NaiveDate) -> Result<plan::PlanAenderungen, String> {
    with_vault(state, |v| plan::aenderungen(v, tag))
}

pub fn snooze_am(state: &AppState, tag: NaiveDate, tage: Option<i64>) -> Result<(), String> {
    let bis = match tage {
        None => None,
        Some(t) if (1..=365).contains(&t) => Some(tag + chrono::Duration::days(t)),
        Some(_) => return Err("Snooze-Dauer muss zwischen 1 und 365 Tagen liegen.".into()),
    };
    with_vault(state, |v| plan::snooze_setzen(v, bis))
}

/// One tool-less, history-free AI turn for the wizard sidebar so "never overwrite silently" is
/// enforced in code rather than only in the prompt (no write/stage tools, no global chat entry).
async fn wizard_tutor_fragen_mit<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    frage: &str,
) -> Result<String, String> {
    crate::pruefung::pruefe_tutor_nicht_stumm(vault)?;
    if frage.trim().is_empty() {
        return Err("Bitte gib eine kurze Nachricht ein.".into());
    }
    let bitte = Bitte {
        system: WIZARD_TUTOR_SYSTEM.into(),
        nachrichten: vec![Nachricht::nutzer(frage.trim())],
        werkzeuge: Vec::new(),
        wahl: Wahl::Keine,
    };
    let mut warnungen = Vec::new();
    let mut still = |_: &str| {};
    let (zug, _) = bezahlt(
        anbieter,
        vault,
        "plan_wizard_tutor",
        1,
        None,
        &bitte,
        &mut still,
        &mut warnungen,
    )
    .await
    .map_err(|e| e.to_string())?;
    if matches!(zug.stop, Stop::Ablehnung) {
        return Err("Das Modell hat die Anfrage abgelehnt.".into());
    }
    let text = zug.text.trim().to_string();
    if text.is_empty() && matches!(zug.stop, Stop::Laenge) {
        return Err("Die Antwort wurde am Token-Limit abgeschnitten.".into());
    }
    Ok(text)
}

pub fn aufgaben_suchen_in(
    state: &AppState,
    fach: &str,
    begriff: &str,
    art: Option<aufgaben_cache::QuellenArt>,
) -> Result<Vec<aufgaben_cache::AufgabenTreffer>, String> {
    with_vault(state, |v| {
        aufgaben_cache::finde_fuer_fach(v, fach, begriff, art)
    })
}

/// Finds matching cached tasks for Plan-Wizard and exam mode without scanning PDFs.
#[tauri::command]
pub async fn aufgaben_suchen(
    state: State<'_, AppState>,
    fach: String,
    begriff: String,
    art: Option<aufgaben_cache::QuellenArt>,
) -> Result<Vec<aufgaben_cache::AufgabenTreffer>, String> {
    aufgaben_suchen_in(&state, &fach, &begriff, art)
}

#[tauri::command]
pub async fn plan_aenderungen(state: State<'_, AppState>) -> Result<plan::PlanAenderungen, String> {
    aenderungen_am(&state, lerntag())
}

#[tauri::command]
pub async fn plan_hinweis_snooze(
    state: State<'_, AppState>,
    tage: Option<i64>,
) -> Result<(), String> {
    snooze_am(&state, lerntag(), tage)
}

// shortcut: own Sperren lock while tutor_frei::sperren is private; share when tutor_frei exposes it.
fn wizard_sperren() -> &'static Mutex<lern_core::limit::Sperren> {
    static S: OnceLock<Mutex<lern_core::limit::Sperren>> = OnceLock::new();
    S.get_or_init(Default::default)
}

#[derive(Debug, Clone)]
struct WizardErsatz {
    verbindung: lern_core::verbindungen::Verbindung,
    grund: lern_core::limit::AusweichGrund,
    vorher: String,
}

impl WizardErsatz {
    fn fehlschlag(&self, fehler: &str) -> String {
        format!(
            "{} Ausweichen auf {} ebenfalls fehlgeschlagen: {}",
            self.vorher,
            self.verbindung.name,
            wizard_grund_satz(fehler)
        )
    }
}

fn wizard_grund_satz(fehler: &str) -> String {
    let fehler = lern_core::absturz::redaktiere(fehler);
    format!("{}.", fehler.trim().trim_end_matches('.'))
}

fn wizard_unkonfiguriert_fehler(fehler: &str) -> bool {
    fehler == OHNE_KEY
        || fehler == NEU_ANMELDEN
        || fehler.contains("Der API-Schlüssel wurde abgelehnt.")
        || fehler.contains("ist nicht angemeldet")
        || fehler.contains("ist auf diesem Rechner nicht zu finden")
}

fn wizard_fallback_kosten_aus(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
) -> lern_core::limit::FallbackKosten {
    use chrono::Datelike;
    let heute = jetzt.date_naive();
    let monatsanfang =
        chrono::NaiveDate::from_ymd_opt(heute.year(), heute.month(), 1).unwrap_or(heute);
    // Fail-closed: if the spending log cannot be read, treat limits as reached so paid API
    // fallback never slips past a configured cap.
    lern_core::limit::FallbackKosten {
        heute_usd: lern_core::ki::ausgegeben_seit_usd(vault, heute).unwrap_or(f64::INFINITY),
        monat_usd: lern_core::ki::ausgegeben_seit_usd(vault, monatsanfang).unwrap_or(f64::INFINITY),
    }
}

fn wizard_vorab_ausweichen_in(
    ordner: &std::path::Path,
    s: &lern_core::limit::Sperren,
    jetzt: DateTime<FixedOffset>,
    kosten: lern_core::limit::FallbackKosten,
    versucht: &mut Vec<String>,
) -> Option<WizardErsatz> {
    if !crate::verbindungen::fallback_aktiv_aus(ordner) {
        return None;
    }
    let (v, _, _) =
        crate::tutor_frei::lauf_aus(ordner, crate::tutor_frei::Zweck::Gespraech, None).ok()?;
    let grund = s.grund(&v.id, jetzt)?;
    if !versucht.contains(&v.id) {
        versucht.push(v.id.clone());
    }
    let n = crate::verbindungen::ausweichen_mit_kostenschutz_aus(
        ordner,
        &[v.id.as_str()],
        s,
        jetzt,
        kosten,
    )
    .verbindung?;
    let warum = match grund {
        lern_core::limit::AusweichGrund::Limit => "Ihr Limit war vor Kurzem erreicht",
        lern_core::limit::AusweichGrund::Ausfall => "Sie ist vor Kurzem ausgefallen",
    };
    Some(WizardErsatz {
        vorher: format!(
            "Gewählte Verbindung ({}) nicht verfügbar: {warum}, sie wird noch übersprungen.",
            v.name
        ),
        verbindung: n,
        grund,
    })
}

#[allow(clippy::too_many_arguments)]
fn wizard_bei_limit_in(
    ordner: &std::path::Path,
    ersatz: Option<&WizardErsatz>,
    fehler: &str,
    s: &mut lern_core::limit::Sperren,
    jetzt: DateTime<FixedOffset>,
    kosten: lern_core::limit::FallbackKosten,
    versucht: &mut Vec<String>,
) -> (
    Option<WizardErsatz>,
    Option<lern_core::limit::KostenschutzSperre>,
) {
    if !crate::verbindungen::fallback_aktiv_aus(ordner) {
        return (None, None);
    }
    let (grund, sperren_grund) = match lern_core::limit::ausweich_grund(fehler) {
        Some(g) => (g, Some(g)),
        None if wizard_unkonfiguriert_fehler(fehler) => (
            ersatz
                .map(|e| e.grund)
                .unwrap_or(lern_core::limit::AusweichGrund::Ausfall),
            None,
        ),
        None => return (None, None),
    };
    let (aktuell, vorher) = match ersatz {
        Some(e) => (e.verbindung.id.clone(), e.fehlschlag(fehler)),
        None => {
            match crate::tutor_frei::lauf_aus(ordner, crate::tutor_frei::Zweck::Gespraech, None) {
                Ok((v, _, _)) => (
                    v.id,
                    format!(
                        "Gewählte Verbindung ({}) fehlgeschlagen: {}",
                        v.name,
                        wizard_grund_satz(fehler)
                    ),
                ),
                Err(_) => return (None, None),
            }
        }
    };
    if let Some(g) = sperren_grund {
        s.sperre_mit(&aktuell, lern_core::limit::sperre_bis(g, fehler, jetzt), g);
    }
    if !versucht.contains(&aktuell) {
        versucht.push(aktuell);
    }
    let nicht: Vec<&str> = versucht.iter().map(String::as_str).collect();
    let erg =
        crate::verbindungen::ausweichen_mit_kostenschutz_aus(ordner, &nicht, s, jetzt, kosten);
    let weiter = erg.verbindung.map(|n| WizardErsatz {
        verbindung: n,
        grund,
        vorher,
    });
    (weiter, erg.kostenschutz)
}

async fn wizard_tutor_mit_fallback<F, Fut>(
    ordner: &std::path::Path,
    vault: &Vault,
    sperren: &Mutex<lern_core::limit::Sperren>,
    jetzt: impl Fn() -> DateTime<FixedOffset>,
    mut ausfuehren: F,
) -> Result<String, String>
where
    F: FnMut(lern_core::verbindungen::Verbindung, String) -> Fut,
    Fut: std::future::Future<Output = Result<String, String>>,
{
    let mut versucht: Vec<String> = Vec::new();
    let mut kosten_cache: Option<lern_core::limit::FallbackKosten> = None;
    let mut ersatz = {
        let t = jetzt();
        let s = sperren.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let prim_gesperrt =
            crate::tutor_frei::lauf_aus(ordner, crate::tutor_frei::Zweck::Gespraech, None)
                .ok()
                .and_then(|(v, _, _)| s.grund(&v.id, t))
                .is_some();
        if prim_gesperrt {
            let kosten = *kosten_cache.get_or_insert_with(|| wizard_fallback_kosten_aus(vault, t));
            wizard_vorab_ausweichen_in(ordner, &s, t, kosten, &mut versucht)
        } else {
            None
        }
    };
    loop {
        let (v, modell) = match &ersatz {
            Some(e) => (e.verbindung.clone(), e.verbindung.modelle.schnell.clone()),
            None => {
                let (v, m, _) =
                    crate::tutor_frei::lauf_aus(ordner, crate::tutor_frei::Zweck::Gespraech, None)?;
                (v, m)
            }
        };
        match ausfuehren(v, modell).await {
            Ok(text) => return Ok(text),
            Err(fehler) => {
                let t = jetzt();
                let kosten =
                    *kosten_cache.get_or_insert_with(|| wizard_fallback_kosten_aus(vault, t));
                let naechster = {
                    let mut s = sperren.lock().unwrap_or_else(|e| e.into_inner());
                    wizard_bei_limit_in(
                        ordner,
                        ersatz.as_ref(),
                        &fehler,
                        &mut s,
                        t,
                        kosten,
                        &mut versucht,
                    )
                };
                match naechster {
                    (Some(weiter), _) => ersatz = Some(weiter),
                    (None, sperre) => {
                        let mut meldung = match &ersatz {
                            Some(e) => e.fehlschlag(&fehler),
                            None => fehler,
                        };
                        if let Some(sperre) = sperre {
                            meldung = format!("{meldung} {}", sperre.meldung());
                        }
                        if ersatz.is_some() {
                            lern_core::applog::schreibe(vault, "Tutor-Ausweichen", &meldung);
                        }
                        return Err(meldung);
                    }
                }
            }
        }
    }
}

#[tauri::command]
pub async fn plan_wizard_tutor_fragen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, crate::tutor::TutorState>,
    frage: String,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    if frage.trim().is_empty() {
        return Err("Bitte gib eine kurze Nachricht ein.".into());
    }
    let daten = crate::sicherung::daten_ordner(&app)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    wizard_tutor_mit_fallback(
        &daten,
        &vault,
        wizard_sperren(),
        || Local::now().fixed_offset(),
        |v, modell| {
            let daten = daten.clone();
            let vault = vault.clone();
            let frage = frage.clone();
            let tutor = &tutor;
            async move {
                let motor = crate::verbindungen::motor_fuer_daten(
                    &daten,
                    tutor,
                    &v,
                    modell,
                    "low",
                    WIZARD_TUTOR_MAX_TOKENS,
                    true,
                )
                .await?;
                wizard_tutor_fragen_mit(&motor, &vault, &frage).await
            }
        },
    )
    .await
}

#[tauri::command]
pub async fn plan_seite(state: State<'_, AppState>) -> Result<PlanSeite, String> {
    seite_am(&state, lerntag())
}

#[tauri::command]
pub async fn plan_vorschlag_entscheiden(
    state: State<'_, AppState>,
    id: String,
    uebernehmen: bool,
) -> Result<(), String> {
    entscheiden_in(&state, &id, uebernehmen)
}

#[tauri::command]
pub async fn plan_rest_vorschlagen(
    state: State<'_, AppState>,
    art: String,
) -> Result<String, String> {
    rest_vorschlagen_am(&state, lerntag(), &art)
}

#[tauri::command]
pub async fn plan_punkt_aendern(
    state: State<'_, AppState>,
    aenderung: plan::PunktAenderung,
) -> Result<plan::Posten, String> {
    punkt_aendern_in(&state, &aenderung)
}

#[tauri::command]
pub async fn plan_punkt_einfuegen(
    state: State<'_, AppState>,
    punkt: plan::PunktEinfuegen,
) -> Result<plan::Posten, String> {
    punkt_einfuegen_in(&state, &punkt)
}

#[tauri::command]
pub async fn plan_punkt_notiz_lesen(
    state: State<'_, AppState>,
    plan: Option<String>,
    posten: String,
) -> Result<Option<String>, String> {
    punkt_notiz_lesen_in(&state, plan.as_deref(), &posten)
}

#[tauri::command]
pub async fn plan_punkt_notiz_schreiben(
    state: State<'_, AppState>,
    plan: Option<String>,
    posten: String,
    text: Option<String>,
) -> Result<Option<String>, String> {
    punkt_notiz_schreiben_in(&state, plan.as_deref(), &posten, text.as_deref())
}

#[tauri::command]
pub async fn plan_punkt_notiz_leeren(
    state: State<'_, AppState>,
    plan: Option<String>,
    posten: String,
) -> Result<(), String> {
    punkt_notiz_schreiben_in(&state, plan.as_deref(), &posten, None).map(|_| ())
}

#[tauri::command]
pub async fn plan_woche_status_setzen(
    state: State<'_, AppState>,
    plan: Option<String>,
    woche: String,
    erledigt: bool,
) -> Result<plan::WocheFortschritt, String> {
    woche_status_setzen_am(&state, lerntag(), plan.as_deref(), &woche, erledigt)
}

#[tauri::command]
pub async fn plan_woche_notiz_lesen(
    state: State<'_, AppState>,
    plan: Option<String>,
    woche: String,
) -> Result<Option<String>, String> {
    woche_notiz_lesen_in(&state, plan.as_deref(), &woche)
}

#[tauri::command]
pub async fn plan_woche_notiz_schreiben(
    state: State<'_, AppState>,
    plan: Option<String>,
    woche: String,
    text: Option<String>,
) -> Result<Option<String>, String> {
    woche_notiz_schreiben_in(&state, plan.as_deref(), &woche, text.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aktueller_vault, open_vault, NO_VAULT};
    use lern_core::plan::{FachWoche, Plan, Posten, Tagesart, Woche};
    use lern_core::Vault;

    fn posten(text: &str) -> Posten {
        Posten {
            id: Id::new(),
            thema: None,
            lektion: None,
            pruefung: None,
            nr: None,
            datei: None,
            seite: None,
            text: Some(text.into()),
            tag: None,
            farbe: None,
            zeichen: None,
            weitere: Default::default(),
        }
    }

    fn woche(ab: NaiveDate, fach: Id, posten: Vec<Posten>) -> Woche {
        Woche {
            ab,
            titel: None,
            tage: (0..5)
                .map(|i| (ab + chrono::Duration::days(i), Tagesart::Ganz))
                .collect(),
            faecher: vec![FachWoche {
                fach,
                lerntage: 1.0,
                posten,
                weitere: Default::default(),
            }],
            weitere: Default::default(),
        }
    }

    fn aufbau() -> (tempfile::TempDir, AppState, Vault, Plan, NaiveDate) {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let fach = Id::new();
        std::fs::create_dir_all(dir.path().join("faecher/t4")).unwrap();
        std::fs::write(
            dir.path().join("faecher/t4/fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: T4\n---\n"),
        )
        .unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let montag: NaiveDate = "2026-12-14".parse().unwrap();
        let plan = Plan {
            id: Id::new(),
            titel: "Semesterplan".into(),
            wochen: vec![
                woche(montag, fach, vec![posten("Gas im Potential")]),
                woche(montag + chrono::Duration::days(7), fach, Vec::new()),
            ],
            meilensteine: Vec::new(),
            streichen: Vec::new(),
            hintergrund: Default::default(),
            text: String::new(),
        };
        let vault = aktueller_vault(&state).unwrap();
        plan::schreiben(&vault, &plan, None).unwrap();
        (dir, state, vault, plan, montag)
    }

    #[test]
    fn seite_shows_plan_titles_and_open_proposals_and_changes_only_on_click() {
        let state = AppState::default();
        let montag: NaiveDate = "2026-12-14".parse().unwrap();
        assert_eq!(seite_am(&state, montag).unwrap_err(), NO_VAULT);
        let (_d, state, vault, plan, montag) = aufbau();

        // A week before the plan starts still shows the plan to come.
        let s = seite_am(&state, montag - chrono::Duration::days(3)).unwrap();
        assert_eq!(s.plan.as_ref().map(|p| p.id), Some(plan.id));
        let s = seite_am(&state, montag).unwrap();
        assert!(s.vorschlaege.is_empty() && s.rest.is_none());
        assert_eq!(s.fortschritt.unwrap().wochen.len(), 2);
        assert_eq!(s.auslastung.unwrap().wochen.len(), 2);

        // Testpunkt 12: the tutor proposes, the new posten has its title, the plan stays.
        let mut nachher = plan.clone();
        let neu = posten("Temperaturausgleich");
        nachher.wochen[1].faecher[0].posten.push(neu.clone());
        let v = plan::vorschlagen(
            &vault,
            &plan::VorschlagEingabe::neu(nachher.clone(), Some("tutor")),
        )
        .unwrap();
        let s = seite_am(&state, montag).unwrap();
        assert_eq!(s.vorschlaege.len(), 1);
        assert_eq!(s.titel[&neu.id], "Temperaturausgleich");
        let bloecke: Vec<Id> = s.begruendung[&v.id].iter().map(|b| b.posten).collect();
        assert_eq!(bloecke, nachher.posten().map(|p| p.id).collect::<Vec<_>>());
        assert_eq!(s.plan.unwrap(), plan);

        // Testpunkt 13: "Lassen" changes nothing.
        entscheiden_in(&state, &v.id.to_string(), false).unwrap();
        let s = seite_am(&state, montag).unwrap();
        assert!(s.vorschlaege.is_empty());
        assert_eq!(s.plan.unwrap(), plan);

        // "Übernehmen" writes the plan.
        let v = plan::vorschlagen(
            &vault,
            &plan::VorschlagEingabe::neu(nachher.clone(), Some("tutor")),
        )
        .unwrap();
        entscheiden_in(&state, &v.id.to_string(), true).unwrap();
        assert_eq!(seite_am(&state, montag).unwrap().plan.unwrap(), nachher);
        assert!(entscheiden_in(&state, &v.id.to_string(), true).is_err());
        assert!(entscheiden_in(&state, "kaputt", true).is_err());
    }

    #[test]
    fn rest_of_the_week_becomes_a_proposal_never_a_change() {
        let (_d, state, _vault, plan, montag) = aufbau();
        let freitag = montag + chrono::Duration::days(4);
        assert!(rest_vorschlagen_am(&state, montag, "verschieben").is_err());

        // Testpunkt 14: on the last learning day the open posten shows as rest.
        let s = seite_am(&state, freitag).unwrap();
        let rest = s.rest.unwrap();
        assert_eq!(rest.faecher.len(), 1);
        assert!(rest.verschieben.is_some());

        assert!(rest_vorschlagen_am(&state, freitag, "irgendwas").is_err());
        let id = rest_vorschlagen_am(&state, freitag, "verschieben").unwrap();
        let s = seite_am(&state, freitag).unwrap();
        assert_eq!(s.vorschlaege.len(), 1);
        assert_eq!(s.vorschlaege[0].id.to_string(), id);
        assert_eq!(s.vorschlaege[0].quelle.as_deref(), Some("app"));
        // Nothing moved before the click.
        assert_eq!(s.plan.unwrap(), plan);
        // Without `streichen` in the plan there is nothing to drop.
        assert!(rest_vorschlagen_am(&state, freitag, "streichen").is_err());
    }

    #[test]
    fn wp1_commands_edit_insert_move_and_keep_plan_and_calendar_synced() {
        let (_d, state, vault, plan, montag) = aufbau();
        let w2 = montag + chrono::Duration::days(7);
        let p0_id = plan.wochen[0].faecher[0].posten[0].id;
        let p0_str = p0_id.to_string();

        // Insert a new point at position 1 with date, color, and symbol.
        let eingefuegt = punkt_einfuegen_in(
            &state,
            &plan::PunktEinfuegen {
                plan: Some(plan.id),
                woche: Some(montag),
                tag: Some(montag + chrono::Duration::days(2)),
                stelle: Some(1),
                titel: Some("Thermodynamik lesen".into()),
                farbe: Some("#1d76db".into()),
                zeichen: Some("buch".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(eingefuegt.tag, Some(montag + chrono::Duration::days(2)));
        assert_eq!(eingefuegt.farbe.as_deref(), Some("#1d76db"));
        assert_eq!(eingefuegt.zeichen.as_deref(), Some("buch"));

        // Both plan and calendar (heute::fristen) see the inserted point.
        let s = seite_am(&state, montag).unwrap();
        assert_eq!(
            s.plan.as_ref().unwrap().wochen[0].faecher[0].posten.len(),
            2
        );
        let kal = heute::fristen(&vault, montag, None).unwrap();
        assert!(kal
            .iter()
            .any(|f| f.id == Some(eingefuegt.id) && f.tag == montag + chrono::Duration::days(2)));

        // Move inserted point across week boundary into week 2 and update title/color.
        let verschoben = punkt_aendern_in(
            &state,
            &plan::PunktAenderung {
                plan: Some(plan.id),
                posten: eingefuegt.id,
                titel: Some(Some("Thermodynamik vertiefen".into())),
                tag: Some(Some(w2 + chrono::Duration::days(3))),
                farbe: Some(Some("#b45309".into())),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(verschoben.tag, Some(w2 + chrono::Duration::days(3)));
        let s2 = seite_am(&state, montag).unwrap();
        let p = s2.plan.unwrap();
        assert_eq!(p.wochen[0].faecher[0].posten.len(), 1);
        assert_eq!(p.wochen[1].faecher[0].posten[0].id, eingefuegt.id);
        let kal2 = heute::fristen(&vault, montag, None).unwrap();
        assert!(kal2
            .iter()
            .any(|f| f.id == Some(eingefuegt.id) && f.tag == w2 + chrono::Duration::days(3)));
        assert!(!kal2
            .iter()
            .any(|f| f.id == Some(eingefuegt.id) && f.tag == montag + chrono::Duration::days(2)));

        // Per-point note: read, write, clear.
        assert_eq!(punkt_notiz_lesen_in(&state, None, &p0_str).unwrap(), None);
        assert_eq!(
            punkt_notiz_schreiben_in(
                &state,
                Some(&plan.id.to_string()),
                &p0_str,
                Some("Formel A")
            )
            .unwrap()
            .as_deref(),
            Some("Formel A")
        );
        assert_eq!(
            punkt_notiz_lesen_in(&state, None, &p0_str)
                .unwrap()
                .as_deref(),
            Some("Formel A")
        );
        assert_eq!(
            punkt_notiz_schreiben_in(&state, None, &p0_str, None).unwrap(),
            None
        );

        // Week manual status & note.
        let wf1 = woche_status_setzen_am(
            &state,
            montag,
            Some(&plan.id.to_string()),
            "2026-12-14",
            true,
        )
        .unwrap();
        assert!(wf1.abgehakt);
        assert_eq!(wf1.status, plan::WochenStatus::Geschafft);
        let wf2 = woche_status_setzen_am(&state, montag, None, "2026-12-14", false).unwrap();
        assert!(!wf2.abgehakt);
        assert_eq!(wf2.status, plan::WochenStatus::Laeuft);

        assert_eq!(
            woche_notiz_schreiben_in(&state, None, "2026-12-14", Some("  Guter Fortschritt  "))
                .unwrap()
                .as_deref(),
            Some("Guter Fortschritt")
        );
        assert_eq!(
            woche_notiz_lesen_in(&state, Some(&plan.id.to_string()), "2026-12-14")
                .unwrap()
                .as_deref(),
            Some("Guter Fortschritt")
        );

        // Reject invalid inputs cleanly.
        assert!(punkt_notiz_lesen_in(&state, None, "kaputt").is_err());
        assert!(woche_notiz_lesen_in(&state, None, "kein-datum").is_err());
    }

    #[test]
    fn aenderungen_snooze_and_abgleich_roundtrip() {
        let (_d, state, vault, plan, montag) = aufbau();
        plan::abgleich_merken(&vault, montag).unwrap();
        let ruhig = aenderungen_am(&state, montag).unwrap();
        assert!(!ruhig.hinweis);

        let alt = aenderungen_am(&state, montag + chrono::Duration::days(20)).unwrap();
        assert!(alt.hinweis);
        assert_eq!(alt.schritte, vec![4]);

        assert!(snooze_am(&state, montag, Some(0)).is_err());
        assert!(snooze_am(&state, montag, Some(400)).is_err());
        snooze_am(&state, montag + chrono::Duration::days(20), Some(7)).unwrap();
        let gesnoozt = aenderungen_am(&state, montag + chrono::Duration::days(21)).unwrap();
        assert!(!gesnoozt.hinweis);
        assert!(gesnoozt.gesnoozt);
        assert_eq!(
            gesnoozt.snooze_bis,
            Some(montag + chrono::Duration::days(27))
        );

        snooze_am(&state, montag + chrono::Duration::days(21), None).unwrap();
        let reset = aenderungen_am(&state, montag + chrono::Duration::days(21)).unwrap();
        assert!(reset.hinweis);
        assert!(!reset.gesnoozt);

        // Accepting a proposal records a fresh baseline.
        let mut nachher = plan.clone();
        nachher.wochen[0].faecher[0].posten.push(posten("Neu"));
        let v = plan::vorschlagen(&vault, &plan::VorschlagEingabe::neu(nachher, Some("tutor")))
            .unwrap();
        entscheiden_in(&state, &v.id.to_string(), true).unwrap();
        assert!(!aenderungen_am(&state, lerntag()).unwrap().hinweis);
    }

    struct FakeAnbieter {
        stop: Stop,
        text: &'static str,
    }

    impl Anbieter for FakeAnbieter {
        fn modell_name(&self) -> &str {
            "fake"
        }

        fn antwort_grenze(&self) -> u32 {
            1024
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            10
        }

        fn kostet(&self) -> bool {
            false
        }

        async fn sende_bitte(
            &self,
            bitte: &Bitte,
            _text: &mut (dyn FnMut(&str) + Send),
        ) -> Result<lern_core::dialog::Zug, lern_ki_http::HttpFehler> {
            assert!(bitte.werkzeuge.is_empty(), "wizard tutor must be tool-less");
            assert_eq!(bitte.wahl, Wahl::Keine, "wizard tutor must forbid tools");
            assert_eq!(bitte.nachrichten.len(), 1, "no global history attached");
            Ok(lern_core::dialog::Zug {
                modell: "fake".into(),
                text: self.text.into(),
                aufrufe: Vec::new(),
                stop: self.stop.clone(),
                verbrauch: Default::default(),
                roh: None,
            })
        }
    }

    #[test]
    fn wizard_tutor_runs_toolless_and_outside_chat() {
        let (_d, _state, vault, _plan, _montag) = aufbau();
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();

        let ok = FakeAnbieter {
            stop: Stop::Ende,
            text: "  Vorschlag bereit  ",
        };
        assert_eq!(
            rt.block_on(wizard_tutor_fragen_mit(&ok, &vault, "OP pausieren"))
                .unwrap(),
            "Vorschlag bereit"
        );
        assert!(rt
            .block_on(wizard_tutor_fragen_mit(&ok, &vault, "   "))
            .is_err());

        let abgelehnt = FakeAnbieter {
            stop: Stop::Ablehnung,
            text: "",
        };
        assert!(rt
            .block_on(wizard_tutor_fragen_mit(&abgelehnt, &vault, "Frage"))
            .is_err());

        let abgeschnitten = FakeAnbieter {
            stop: Stop::Laenge,
            text: "",
        };
        assert!(rt
            .block_on(wizard_tutor_fragen_mit(&abgeschnitten, &vault, "Frage"))
            .is_err());

        // No global chat entry written to the vault.
        assert!(lern_core::log::read_shared(&vault.path("tutor"))
            .map(|l| l.events.is_empty())
            .unwrap_or(true));
    }

    #[test]
    fn aufgaben_suchen_returns_cached_tasks_without_pdf_scan() {
        let (_d, state, vault, _plan, _montag) = aufbau();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("Mech")).unwrap();
        std::fs::write(
            drive.path().join("Mech/Blatt1.pdf"),
            lern_core::testvault::pdf("Blatt 1", 3),
        )
        .unwrap();
        lern_core::pdf::ordner_hinzufuegen(&vault, drive.path()).unwrap();
        let fach = lern_core::objekte::create(&vault, lern_core::objekte::Typ::Fach, "Mech", None)
            .unwrap();
        let fach_id = fach.id().unwrap().to_string();
        std::fs::write(
            fach.path.parent().unwrap().join(lern_core::leseplan::DATEI),
            format!(
                "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Plan\nfach: {fach_id}\nabschnitte:\n- nr: '1'\n  titel: Blatt 1\n  link: Mech/Blatt1.pdf#page=1\n---\n"
            ),
        )
        .unwrap();
        lern_core::pdftext::ablegen(
            &vault,
            "Mech/Blatt1.pdf",
            &[lern_core::quelltext::SeitenText {
                seite: 1,
                text: "Aufgabe 1: Fourier-Analyse (10 P.)\nBerechnen Sie das Integral.".into(),
            }],
        )
        .unwrap();
        lern_core::aufgaben_cache::erstelle_lokal(
            &vault,
            "Mech/Blatt1.pdf",
            aufgaben_cache::QuellenArt::Uebungsblatt,
        )
        .unwrap()
        .unwrap();

        let hits = aufgaben_suchen_in(
            &state,
            &fach_id,
            "fourier",
            Some(aufgaben_cache::QuellenArt::Uebungsblatt),
        )
        .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].aufgabe.nr, "1");
    }

    #[test]
    fn wizard_tutor_fragen_blocks_during_active_written_exam() {
        let (_d, state, vault, _plan, _montag) = aufbau();
        let fach =
            lern_core::objekte::create(&vault, lern_core::objekte::Typ::Fach, "Physik", None)
                .unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let entwurf = lern_core::altpruefung_import::ImportEntwurf {
            titel: "Thermo Klausur".into(),
            fach: fach_id,
            datum: None,
            pruefer: None,
            dauer_min: Some(90),
            hilfsmittel: Vec::new(),
            pdf_pfad: None,
            aufgespart: true,
            aufgaben: vec![lern_core::altpruefung_import::ImportAufgabe {
                nr: "1".into(),
                titel: "Carnot".into(),
                punkte: 10.0,
                thema: None,
                pdf_seite: None,
                text: None,
            }],
        };
        let erg = crate::pruefung::import_speichern_von(&state, &entwurf).unwrap();
        let probe_id = crate::pruefung::probe_starten_optionen_von(
            &state,
            &erg.id.to_string(),
            &lern_core::probepruefung::ProbeStartOptionen {
                limit_min: None,
                zeit_aktiv: false,
                schreib_modus: Some("app".into()),
                zwischen_korrektur: false,
                brett_id: None,
            },
        )
        .unwrap();

        struct NieAufrufen;
        impl Anbieter for NieAufrufen {
            fn modell_name(&self) -> &str {
                "nie"
            }

            fn antwort_grenze(&self) -> u32 {
                1024
            }

            fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
                10
            }

            fn kostet(&self) -> bool {
                false
            }

            async fn sende_bitte(
                &self,
                _bitte: &Bitte,
                _text: &mut (dyn FnMut(&str) + Send),
            ) -> Result<lern_core::dialog::Zug, lern_ki_http::HttpFehler> {
                panic!("provider must not be called while written exam is active");
            }
        }

        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let err = rt
            .block_on(wizard_tutor_fragen_mit(
                &NieAufrufen,
                &vault,
                "Hilf mir bei Aufgabe 1",
            ))
            .unwrap_err();
        assert!(err.contains("stummgeschaltet"), "{err}");

        crate::probe_abgeben_von(&state, &probe_id).unwrap();
        let ok = FakeAnbieter {
            stop: Stop::Ende,
            text: "Wieder erlaubt",
        };
        assert_eq!(
            rt.block_on(wizard_tutor_fragen_mit(&ok, &vault, "Plan anpassen"))
                .unwrap(),
            "Wieder erlaubt"
        );
    }

    #[test]
    fn wizard_tutor_fallback_bei_limit_ausfall_und_schalter() {
        use lern_core::verbindungen::{Alt, Verbindungen};

        let (_d, _state, vault, _plan, _montag) = aufbau();
        let daten = tempfile::tempdir().unwrap();
        let mut alle = Verbindungen::aus_alt(&Alt::default(), false);
        let erste = alle.verbindungen[0].id.clone();
        let mut zweite = alle.verbindungen[0].clone();
        zweite.id = "zweite".into();
        zweite.name = "Zweite".into();
        zweite.schluessel = Some("anthropic-api-key-zweite".into());
        alle.verbindungen.push(zweite);
        alle.tutoren.frei = Some(erste.clone());
        alle.fallback.aktiv = true;
        alle.fallback.kostenpflichtig_erlauben = true;
        alle.speichere(daten.path()).unwrap();

        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let t0 = DateTime::parse_from_rfc3339("2026-05-01T10:00:00+02:00").unwrap();
        let sperren = Mutex::new(lern_core::limit::Sperren::default());

        // 1. Rate-limit on primary falls back to secondary and locks primary.
        let mut aufrufe: Vec<String> = Vec::new();
        let antwort = rt
            .block_on(wizard_tutor_mit_fallback(
                daten.path(),
                &vault,
                &sperren,
                || t0,
                |v, _m| {
                    aufrufe.push(v.id.clone());
                    let id = v.id;
                    async move {
                        if id == "zweite" {
                            Ok("Antwort vom Fallback".into())
                        } else {
                            Err("HTTP 429 Too Many Requests".into())
                        }
                    }
                },
            ))
            .unwrap();
        assert_eq!(antwort, "Antwort vom Fallback");
        assert_eq!(aufrufe, vec![erste.clone(), "zweite".to_string()]);
        assert!(sperren.lock().unwrap().grund(&erste, t0).is_some());

        // 2. Subsequent turn skips the still-locked primary via vorab_ausweichen.
        aufrufe.clear();
        let antwort2 = rt
            .block_on(wizard_tutor_mit_fallback(
                daten.path(),
                &vault,
                &sperren,
                || t0,
                |v, _m| {
                    aufrufe.push(v.id.clone());
                    async move { Ok("Direkt Fallback".into()) }
                },
            ))
            .unwrap();
        assert_eq!(antwort2, "Direkt Fallback");
        assert_eq!(aufrufe, vec!["zweite".to_string()]);

        // 3. When fallback also fails, both primary and fallback reasons stay in the error.
        let err = rt
            .block_on(wizard_tutor_mit_fallback(
                daten.path(),
                &vault,
                &sperren,
                || t0,
                |_v, _m| async move { Err("HTTP 503 Service Unavailable".into()) },
            ))
            .unwrap_err();
        assert!(err.contains("nicht verfügbar"), "{err}");
        assert!(err.contains("Zweite"), "{err}");
        assert!(err.contains("503"), "{err}");

        // 4. Unconfigured primary falls back without locking primary.
        let frische_sperren = Mutex::new(lern_core::limit::Sperren::default());
        aufrufe.clear();
        let antwort3 = rt
            .block_on(wizard_tutor_mit_fallback(
                daten.path(),
                &vault,
                &frische_sperren,
                || t0,
                |v, _m| {
                    aufrufe.push(v.id.clone());
                    let id = v.id;
                    async move {
                        if id == "zweite" {
                            Ok("OK nach OHNE_KEY".into())
                        } else {
                            Err(OHNE_KEY.into())
                        }
                    }
                },
            ))
            .unwrap();
        assert_eq!(antwort3, "OK nach OHNE_KEY");
        assert_eq!(aufrufe, vec![erste.clone(), "zweite".to_string()]);
        assert!(frische_sperren.lock().unwrap().grund(&erste, t0).is_none());

        // 5. Fallback switch OFF: never falls back on 429 and never skips locked primary.
        alle.fallback.aktiv = false;
        alle.speichere(daten.path()).unwrap();
        aufrufe.clear();
        let err_aus = rt
            .block_on(wizard_tutor_mit_fallback(
                daten.path(),
                &vault,
                &sperren,
                || t0,
                |v, _m| {
                    aufrufe.push(v.id.clone());
                    async move { Err("HTTP 429 Too Many Requests".into()) }
                },
            ))
            .unwrap_err();
        assert_eq!(aufrufe, vec![erste]);
        assert!(err_aus.contains("429"), "{err_aus}");
    }
}
