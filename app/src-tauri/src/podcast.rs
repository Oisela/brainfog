//! Tauri job runner and commands for Podcasts (`0.9 A2`).
//! Reuses `lern_core::podcast` (data model, cost preview, WAV stitching, atomic storage)
//! and `lern_ki_http::podcast_tts` (Gemini TTS & ElevenLabs Dialogue).
//!
//! All episode JSON and audio files live under `<vault>/.lern/podcasts/<fach_slug>/Podcasts/`
//! so large binary audio never enters the vault git repository.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use chrono::Utc;
use lern_core::podcast::{
    eindeutiger_slug, lade_folge, liste_folgen, loesche_folge, pruefe_slug, schaetze_vorschau,
    speicher::pruefe_audio_datei, speichere_folge, stiche_pcm_zu_wav, KostenVorschau,
    PodcastAnbieter, PodcastFolge, PodcastFormat, PodcastKapitel, PodcastLaenge,
    PodcastLesezeichen, PodcastTiefe, SprecherTurn, WavFormat, DRILL_STILLE_STANDARD_S, ORDNER,
    SCHEMA_VERSION, STANDARD_KANAELE, STANDARD_SAMPLE_RATE,
};
use lern_core::slug::slug as slugify;
use lern_core::verbindungen::{ART_ELEVENLABS, ART_GOOGLE_API};
use lern_core::{notiz, objekte, themenbloecke, Id, Vault};
use lern_ki_http::podcast_tts::{
    elevenlabs_dialogue_synthetisieren_bezahlt, DialogTurn, ElevenLabsDialogTurn, GeminiTtsClient,
    GeminiTtsKonfig, SprecherStimme, GEMINI_TTS_STANDARD_STIMMEN,
};
use lern_ki_http::{bezahlt, ElevenLabs, ElevenLabsKonfig};
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::sicherung::daten_ordner;
use crate::tutor::blockierend;
use crate::{aktueller_vault, verbindungen, AppState};

const LERN_ORDNER: &str = ".lern";
const PODCASTS_CACHE_ORDNER: &str = "podcasts";
const MAX_QUELLE_TEXT_ZEICHEN: usize = 1200;

/// Shared state of the background podcast synthesis job.
#[derive(Default)]
pub struct PodcastState {
    stand: Arc<Mutex<Option<PodcastJobStand>>>,
    abbruch: Arc<Mutex<Option<Arc<AtomicBool>>>>,
}

impl PodcastState {
    /// Cancels any running synthesis job and clears vault-specific job state.
    pub(crate) fn abbrechen(&self) {
        // Same lock order (`abbruch` -> `stand`) as `setze_stand_wenn_aktiv`.
        let mut abbruch = self.abbruch.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flag) = abbruch.take() {
            flag.store(true, Ordering::Relaxed);
        }
        *self.stand.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PodcastJobStatus {
    Laeuft,
    Fertig,
    Abgebrochen,
    Fehler,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PodcastJobStand {
    pub status: PodcastJobStatus,
    pub fach: String,
    pub slug: String,
    pub titel: String,
    pub kapitel_fertig: usize,
    pub kapitel_gesamt: usize,
    pub meldung: String,
    pub fehler: Option<String>,
    pub kosten_usd: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KostenVorschauDto {
    pub zeichen: usize,
    pub stille_s: f64,
    pub dauer_s: f64,
    pub kosten_usd: f64,
}

impl From<KostenVorschau> for KostenVorschauDto {
    fn from(v: KostenVorschau) -> Self {
        Self {
            zeichen: v.zeichen,
            stille_s: v.stille_s,
            dauer_s: v.dauer_s,
            kosten_usd: v.kosten_usd,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PodcastQuelle {
    pub id: String,
    pub titel: String,
    /// `"thema"`, `"notiz"`, `"lektion"` or `"pdf"`.
    pub art: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct SkriptAuftrag {
    pub fach: String,
    pub titel: Option<String>,
    pub quellen: Vec<String>,
    pub format: PodcastFormat,
    pub laenge: PodcastLaenge,
    pub tiefe: PodcastTiefe,
    pub sprache: String,
    pub anbieter: PodcastAnbieter,
    pub wunsch: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SkriptEntwurfErgebnis {
    pub folge: PodcastFolge,
    pub vorschau: KostenVorschauDto,
    pub hinweis: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ExportErgebnis {
    pub pfad: String,
    pub format: String,
    pub bytes: u64,
}

#[derive(Debug, Clone)]
struct QuellInhalt {
    titel: String,
    text: String,
}

/// Validates that `pfad` is not a symlink (missing paths are allowed).
fn pruefe_kein_symlink(pfad: &Path) -> Result<(), String> {
    match std::fs::symlink_metadata(pfad) {
        Ok(meta) if meta.file_type().is_symlink() => Err(format!(
            "Symlinks sind im Podcast-Cache nicht erlaubt: {}",
            pfad.display()
        )),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Pfad nicht lesbar ({}): {e}", pfad.display())),
    }
}

/// Produces a deterministic, collision-safe slug for a subject identifier inside `.lern/podcasts/`.
pub fn fach_ordner_slug(fach: &str) -> Result<String, String> {
    let trimmed = fach.trim();
    if trimmed.is_empty() {
        return Err("Kein Fach angegeben.".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    if pruefe_slug(&lower).is_ok() {
        return Ok(lower);
    }
    let basis = slugify(trimmed);
    if pruefe_slug(&basis).is_ok() {
        Ok(basis)
    } else {
        Err(format!("Ungültige Fach-ID für Podcasts: {fach:?}"))
    }
}

/// Resolves `<vault_root>/.lern/podcasts/<fach_slug>` after verifying no symlinks exist.
/// `lern_core::podcast::speicher` places `<slug>.podcast.json` inside its `Podcasts/` subfolder.
pub fn podcast_basis_ordner(vault_root: &Path, fach: &str) -> Result<PathBuf, String> {
    let fslug = fach_ordner_slug(fach)?;
    let lern = vault_root.join(LERN_ORDNER);
    let cache = lern.join(PODCASTS_CACHE_ORDNER);
    let basis = cache.join(fslug);
    pruefe_kein_symlink(&lern)?;
    pruefe_kein_symlink(&cache)?;
    pruefe_kein_symlink(&basis)?;
    pruefe_kein_symlink(&basis.join(ORDNER))?;
    Ok(basis)
}

fn folge_audio_pfad(basis: &Path, audio_datei: &str) -> Result<PathBuf, String> {
    pruefe_audio_datei(audio_datei).map_err(|e| e.to_string())?;
    let pfad = basis.join(ORDNER).join(audio_datei);
    pruefe_kein_symlink(&pfad)?;
    Ok(pfad)
}

/// Lists topics, topic notes, lessons and script PDFs of a subject as selectable podcast sources.
fn quellen_fuer_fach(vault: &Vault, fach: &str) -> Result<Vec<PodcastQuelle>, String> {
    let fach_id: Id = fach
        .parse()
        .map_err(|_| "Ungültige Fach-ID für Podcast-Quellen.".to_string())?;
    let heute = chrono::Local::now().date_naive();
    let bloecke =
        themenbloecke::themen_bloecke(vault, fach_id, heute).map_err(|e| e.to_string())?;

    let mut quellen = Vec::new();
    for b in bloecke {
        quellen.push(PodcastQuelle {
            id: format!("thema:{}", b.id),
            titel: b.titel.clone(),
            art: "thema".into(),
        });
        if let Ok(tid) = b.id.parse::<Id>() {
            if let Ok(Some(n)) = notiz::notiz_lesen(vault, tid) {
                if !n.text.trim().is_empty() {
                    quellen.push(PodcastQuelle {
                        id: format!("notiz:{tid}"),
                        titel: format!("Notiz: {}", b.titel),
                        art: "notiz".into(),
                    });
                }
            }
        }
        for a in b.aufgaben {
            if let Some(lid) = a.lektion {
                quellen.push(PodcastQuelle {
                    id: format!("lektion:{lid}"),
                    titel: a.titel,
                    art: "lektion".into(),
                });
            }
        }
        for s in b.skript {
            let label = match s.seiten.as_deref() {
                Some(seiten) if !seiten.trim().is_empty() => format!("{} (S. {seiten})", s.titel),
                _ => s.titel,
            };
            quellen.push(PodcastQuelle {
                id: format!("pdf:{}", s.nr),
                titel: label,
                art: "pdf".into(),
            });
        }
    }
    Ok(quellen)
}

fn kuerze(text: &str, max_zeichen: usize) -> String {
    let bereinigt = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if bereinigt.chars().count() <= max_zeichen {
        return bereinigt;
    }
    let mut out: String = bereinigt.chars().take(max_zeichen).collect();
    out.push('…');
    out
}

fn lade_quell_inhalte(vault: &Vault, auftrag: &SkriptAuftrag) -> Vec<QuellInhalt> {
    let mut inhalte = Vec::new();
    let verfuegbar = quellen_fuer_fach(vault, &auftrag.fach).unwrap_or_default();

    for qid in &auftrag.quellen {
        let titel = verfuegbar
            .iter()
            .find(|q| q.id == *qid)
            .map(|q| q.titel.clone())
            .unwrap_or_else(|| qid.clone());

        let text = if let Some(rest) = qid.strip_prefix("thema:") {
            rest.parse::<Id>()
                .ok()
                .and_then(|id| notiz::notiz_lesen(vault, id).ok().flatten())
                .map(|n| kuerze(&n.text, MAX_QUELLE_TEXT_ZEICHEN))
                .unwrap_or_default()
        } else if let Some(rest) = qid.strip_prefix("notiz:") {
            rest.parse::<Id>()
                .ok()
                .and_then(|id| notiz::notiz_lesen(vault, id).ok().flatten())
                .map(|n| kuerze(&n.text, MAX_QUELLE_TEXT_ZEICHEN))
                .unwrap_or_default()
        } else if let Some(rest) = qid.strip_prefix("lektion:") {
            rest.parse::<Id>()
                .ok()
                .and_then(|id| objekte::find(vault, id).ok().flatten())
                .map(|o| kuerze(&o.doc.body, MAX_QUELLE_TEXT_ZEICHEN))
                .unwrap_or_default()
        } else {
            String::new()
        };

        inhalte.push(QuellInhalt { titel, text });
    }
    inhalte
}

/// Builds a deterministic, honest podcast script draft directly from the selected source titles/excerpts.
fn entwurf_lokal(auftrag: &SkriptAuftrag, inhalte: &[QuellInhalt]) -> PodcastFolge {
    let id = Id::new();
    let fallback_titel = match inhalte.first() {
        Some(q) => q.titel.clone(),
        None => "Neue Podcast-Folge".into(),
    };
    let titel = auftrag
        .titel
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or(fallback_titel);
    let slug = eindeutiger_slug(&id, &titel);

    let quellen: Vec<QuellInhalt> = if inhalte.is_empty() {
        vec![QuellInhalt {
            titel: titel.clone(),
            text: "Ergänze hier die wichtigsten Kernpunkte vor dem Vertonen.".into(),
        }]
    } else {
        inhalte.to_vec()
    };

    let kapitel: Vec<PodcastKapitel> = quellen
        .iter()
        .map(|q| {
            let kern = if q.text.is_empty() {
                format!("Schauen wir uns die Grundlagen zu {} an.", q.titel)
            } else {
                q.text.clone()
            };
            let wunsch_zusatz = auftrag
                .wunsch
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|w| format!(" Fokus dabei: {w}."))
                .unwrap_or_default();

            let turns = match auftrag.format {
                PodcastFormat::Gespraech => vec![
                    SprecherTurn {
                        sprecher: "Moderator".into(),
                        text: format!("Worum geht es bei {}{wunsch_zusatz}?", q.titel),
                        start_s: 0.0,
                        ende_s: 0.0,
                        pause_nach_s: None,
                    },
                    SprecherTurn {
                        sprecher: "Erklaerer".into(),
                        text: kern,
                        start_s: 0.0,
                        ende_s: 0.0,
                        pause_nach_s: None,
                    },
                ],
                PodcastFormat::Briefing => vec![SprecherTurn {
                    sprecher: "Briefing".into(),
                    text: format!("{}: {kern}{wunsch_zusatz}", q.titel),
                    start_s: 0.0,
                    ende_s: 0.0,
                    pause_nach_s: None,
                }],
                PodcastFormat::PruefungsDrill => vec![
                    SprecherTurn {
                        sprecher: "Pruefer".into(),
                        text: format!("Erkläre in eigenen Worten: {}!", q.titel),
                        start_s: 0.0,
                        ende_s: 0.0,
                        pause_nach_s: Some(DRILL_STILLE_STANDARD_S),
                    },
                    SprecherTurn {
                        sprecher: "Erklaerer".into(),
                        text: kern,
                        start_s: 0.0,
                        ende_s: 0.0,
                        pause_nach_s: None,
                    },
                ],
            };
            PodcastKapitel {
                titel: q.titel.clone(),
                start_s: 0.0,
                ende_s: 0.0,
                turns,
            }
        })
        .collect();

    let vorschau = schaetze_vorschau(&kapitel, auftrag.anbieter, 1.0);
    PodcastFolge {
        schema: SCHEMA_VERSION,
        id,
        slug,
        titel,
        format: auftrag.format,
        laenge: auftrag.laenge,
        tiefe: auftrag.tiefe,
        sprache: if auftrag.sprache.trim().is_empty() {
            "de".into()
        } else {
            auftrag.sprache.trim().to_string()
        },
        anbieter: auftrag.anbieter,
        quellen: auftrag.quellen.clone(),
        audio_datei: None,
        dauer_s: vorschau.dauer_s,
        gehoert_s: 0.0,
        erstellt_am: Utc::now(),
        kapitel,
        lesezeichen: Vec::new(),
    }
}

/// Parses a JSON array of `PodcastKapitel` (raw or wrapped in markdown code fences).
pub fn parse_skript_antwort(roh: &str) -> Result<Vec<PodcastKapitel>, String> {
    let bereinigt = roh
        .trim()
        .strip_prefix("```json")
        .or_else(|| roh.trim().strip_prefix("```"))
        .and_then(|s| s.strip_suffix("```"))
        .unwrap_or(roh)
        .trim();
    let kapitel: Vec<PodcastKapitel> = serde_json::from_str(bereinigt)
        .map_err(|e| format!("KI-Antwort enthält kein gültiges Kapitel-JSON: {e}"))?;
    if kapitel.is_empty() || kapitel.iter().all(|k| k.turns.is_empty()) {
        return Err("KI-Antwort enthält keine gesprochenen Abschnitte.".into());
    }
    Ok(kapitel)
}

/// Updates listening position safely inside `<basis>/Podcasts/<slug>.podcast.json`.
pub fn fortschritt_aktualisieren(
    basis: &Path,
    slug: &str,
    gehoert_s: f64,
) -> Result<PodcastFolge, String> {
    if !gehoert_s.is_finite() || gehoert_s < 0.0 {
        return Err("Ungültige Hörposition.".into());
    }
    let mut folge = lade_folge(basis, slug).map_err(|e| e.to_string())?;
    folge.gehoert_s = if folge.dauer_s > 0.0 {
        gehoert_s.min(folge.dauer_s)
    } else {
        gehoert_s
    };
    speichere_folge(basis, &folge).map_err(|e| e.to_string())?;
    Ok(folge)
}

/// Appends a bookmark ("Stelle merken") to `<basis>/Podcasts/<slug>.podcast.json`.
pub fn lesezeichen_hinzufuegen_in(
    basis: &Path,
    slug: &str,
    zeit_s: f64,
    zitat: &str,
    frage: Option<&str>,
) -> Result<PodcastFolge, String> {
    if !zeit_s.is_finite() || zeit_s < 0.0 {
        return Err("Ungültiger Zeitstempel für das Lesezeichen.".into());
    }
    let mut folge = lade_folge(basis, slug).map_err(|e| e.to_string())?;
    let frage = frage
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    folge.lesezeichen.push(PodcastLesezeichen {
        id: Id::new(),
        zeit_s,
        zitat: zitat.trim().to_string(),
        frage,
        erstellt_am: Utc::now(),
    });
    speichere_folge(basis, &folge).map_err(|e| e.to_string())?;
    Ok(folge)
}

/// Removes a bookmark by ID from `<basis>/Podcasts/<slug>.podcast.json`.
pub fn lesezeichen_loeschen_in(
    basis: &Path,
    slug: &str,
    lesezeichen_id: &str,
) -> Result<PodcastFolge, String> {
    let zid: Id = lesezeichen_id
        .parse()
        .map_err(|_| "Ungültige Lesezeichen-ID.".to_string())?;
    let mut folge = lade_folge(basis, slug).map_err(|e| e.to_string())?;
    folge.lesezeichen.retain(|lz| lz.id != zid);
    speichere_folge(basis, &folge).map_err(|e| e.to_string())?;
    Ok(folge)
}

/// Deletes an episode's JSON file and its audio file (if present).
pub fn loesche_folge_und_audio(basis: &Path, slug: &str) -> Result<(), String> {
    pruefe_slug(slug).map_err(|e| e.to_string())?;
    if let Ok(folge) = lade_folge(basis, slug) {
        if let Some(audio) = folge.audio_datei.as_deref() {
            if let Ok(apfad) = folge_audio_pfad(basis, audio) {
                let _ = lern_core::atomic::remove_file(&apfad);
            }
        }
    }
    loesche_folge(basis, slug).map_err(|e| e.to_string())
}

fn pruefe_exportierbares_audio(basis: &Path, slug: &str) -> Result<(PathBuf, String), String> {
    let folge = lade_folge(basis, slug).map_err(|e| e.to_string())?;
    let audio_name = folge
        .audio_datei
        .as_deref()
        .ok_or_else(|| "Für diese Folge wurde noch kein Audio erzeugt.".to_string())?;
    let quelle = folge_audio_pfad(basis, audio_name)?;
    if !quelle.is_file() {
        return Err("Die Audio-Datei dieser Folge fehlt im Cache.".into());
    }
    let format = Path::new(audio_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if format != "wav" {
        return Err("Nur WAV-Audio-Dateien können exportiert werden.".into());
    }
    Ok((quelle, format))
}

/// Copies the validated episode audio file atomically to a `.wav` `ziel_pfad`, never spoofing WAV as MP3.
pub fn exportiere_audio(
    basis: &Path,
    slug: &str,
    ziel_pfad: &Path,
) -> Result<ExportErgebnis, String> {
    exportiere_audio_mit(basis, slug, ziel_pfad, true)
}

fn exportiere_audio_mit(
    basis: &Path,
    slug: &str,
    ziel_pfad: &Path,
    ueberschreiben_erlaubt: bool,
) -> Result<ExportErgebnis, String> {
    if ziel_pfad.as_os_str().is_empty() || ziel_pfad.to_string_lossy().contains('\0') {
        return Err("Ungültiger Export-Pfad.".into());
    }
    if !ziel_pfad
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("wav"))
    {
        return Err("Zielpfad für den Audio-Export muss auf `.wav` enden.".into());
    }
    pruefe_kein_symlink(ziel_pfad)?;
    let (quelle, format) = pruefe_exportierbares_audio(basis, slug)?;
    let daten =
        std::fs::read(&quelle).map_err(|e| format!("Audio konnte nicht exportiert werden: {e}"))?;
    let bytes = daten.len() as u64;
    if ueberschreiben_erlaubt {
        lern_core::atomic::write_atomic(ziel_pfad, &daten)
            .map_err(|e| format!("Export-Datei konnte nicht gespeichert werden: {e}"))?;
    } else {
        lern_core::atomic::write_atomic_new(ziel_pfad, &daten).map_err(|e| match e {
            lern_core::Error::Io { ref source, .. }
                if source.kind() == std::io::ErrorKind::AlreadyExists =>
            {
                "Die Zieldatei existiert bereits. Bitte den Dateinamen mit `.wav` auswählen, um das Überschreiben zu bestätigen.".to_string()
            }
            other => format!("Export-Datei konnte nicht gespeichert werden: {other}"),
        })?;
    }
    Ok(ExportErgebnis {
        pfad: ziel_pfad.display().to_string(),
        format,
        bytes,
    })
}

async fn exportiere_audio_fuer_auswahl(
    basis: PathBuf,
    slug: String,
    auswahl: Option<PathBuf>,
) -> Result<Option<ExportErgebnis>, String> {
    let Some(roh) = auswahl else {
        return Ok(None);
    };
    blockierend(move || {
        let ziel = ergaenze_wav_endung(roh.clone());
        if ziel == roh {
            exportiere_audio(&basis, &slug, &ziel)
        } else {
            // `.wav` was appended after the OS save dialog closed, so the dialog never asked
            // about overwriting `<name>.wav`; refuse to clobber an existing file.
            exportiere_audio_mit(&basis, &slug, &ziel, false)
        }
    })
    .await
    .map(Some)
}

/// Abstracted single-turn TTS synthesis so the job runner is unit-testable without API keys.
struct TurnAudio {
    pcm: Vec<u8>,
    sample_rate: u32,
    kosten_usd: f64,
}

/// Maps each episode turn deterministically to voice index `0` or `1`:
/// briefings always use voice `0`; dialogues and drills bind each speaker consistently across the episode.
fn stimmen_index_fuer_turns(format: PodcastFormat, kapitel: &[PodcastKapitel]) -> Vec<Vec<usize>> {
    if format == PodcastFormat::Briefing {
        return kapitel
            .iter()
            .map(|k| vec![0usize; k.turns.len()])
            .collect();
    }
    let mut sprecher_zu_index: HashMap<String, usize> = HashMap::new();
    let mut naechster = 0usize;
    kapitel
        .iter()
        .map(|k| {
            k.turns
                .iter()
                .map(|t| {
                    let key = t.sprecher.trim().to_lowercase();
                    *sprecher_zu_index.entry(key).or_insert_with(|| {
                        let idx = naechster % 2;
                        naechster += 1;
                        idx
                    })
                })
                .collect()
        })
        .collect()
}

/// Updates job status only if `mein_abbruch` is still the active job (lock order: `aktiv_abbruch` -> `stand`).
fn setze_stand_wenn_aktiv(
    stand: &Arc<Mutex<Option<PodcastJobStand>>>,
    aktiv_abbruch: &Arc<Mutex<Option<Arc<AtomicBool>>>>,
    mein_abbruch: &Arc<AtomicBool>,
    wert: PodcastJobStand,
) {
    let guard = aktiv_abbruch.lock().unwrap_or_else(|e| e.into_inner());
    let ist_aktiv = guard
        .as_ref()
        .is_some_and(|aktiv| Arc::ptr_eq(aktiv, mein_abbruch));
    if ist_aktiv {
        *stand.lock().unwrap_or_else(|e| e.into_inner()) = Some(wert);
    }
}

async fn synthetisiere_folge_mit<F, Fut>(
    basis: &Path,
    fach: &str,
    mut folge: PodcastFolge,
    abbruch: Arc<AtomicBool>,
    aktiv_abbruch: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    stand: Arc<Mutex<Option<PodcastJobStand>>>,
    mut synth: F,
) -> Result<PodcastFolge, String>
where
    F: FnMut(usize, &SprecherTurn) -> Fut,
    Fut: std::future::Future<Output = Result<TurnAudio, String>>,
{
    let slug = folge.slug.clone();
    let titel = folge.titel.clone();
    let kapitel_gesamt = folge.kapitel.len();
    let setze_fehler_oder_abbruch =
        |kapitel_fertig: usize, meldung: &str, err: String, kosten_usd: f64| -> String {
            let abgebrochen = abbruch.load(Ordering::Relaxed);
            setze_stand_wenn_aktiv(
                &stand,
                &aktiv_abbruch,
                &abbruch,
                PodcastJobStand {
                    status: if abgebrochen {
                        PodcastJobStatus::Abgebrochen
                    } else {
                        PodcastJobStatus::Fehler
                    },
                    fach: fach.into(),
                    slug: slug.clone(),
                    titel: titel.clone(),
                    kapitel_fertig,
                    kapitel_gesamt,
                    meldung: if abgebrochen {
                        "Vertonung abgebrochen.".into()
                    } else {
                        meldung.into()
                    },
                    fehler: if abgebrochen { None } else { Some(err.clone()) },
                    kosten_usd,
                },
            );
            err
        };

    pruefe_slug(&folge.slug).map_err(|e| {
        setze_fehler_oder_abbruch(0, "Vertonung fehlgeschlagen.", e.to_string(), 0.0)
    })?;
    // Persist script first so it stays readable even if synthesis fails or is cancelled.
    speichere_folge(basis, &folge).map_err(|e| {
        setze_fehler_oder_abbruch(
            0,
            "Skript konnte nicht gespeichert werden.",
            e.to_string(),
            0.0,
        )
    })?;

    let stimmen_plan = stimmen_index_fuer_turns(folge.format, &folge.kapitel);
    let mut gesamt_kosten = 0.0f64;
    let mut turn_chunks = Vec::new();
    let mut sample_rate = STANDARD_SAMPLE_RATE;
    let mut rate_gesetzt = false;

    for (kap_idx, kap) in folge.kapitel.iter().enumerate() {
        if abbruch.load(Ordering::Relaxed) {
            setze_stand_wenn_aktiv(
                &stand,
                &aktiv_abbruch,
                &abbruch,
                PodcastJobStand {
                    status: PodcastJobStatus::Abgebrochen,
                    fach: fach.into(),
                    slug: folge.slug.clone(),
                    titel: folge.titel.clone(),
                    kapitel_fertig: kap_idx,
                    kapitel_gesamt,
                    meldung: "Vertonung abgebrochen.".into(),
                    fehler: None,
                    kosten_usd: gesamt_kosten,
                },
            );
            return Err("Vertonung abgebrochen.".into());
        }

        setze_stand_wenn_aktiv(
            &stand,
            &aktiv_abbruch,
            &abbruch,
            PodcastJobStand {
                status: PodcastJobStatus::Laeuft,
                fach: fach.into(),
                slug: folge.slug.clone(),
                titel: folge.titel.clone(),
                kapitel_fertig: kap_idx,
                kapitel_gesamt,
                meldung: format!("Vertont Kapitel {}/{kapitel_gesamt} …", kap_idx + 1),
                fehler: None,
                kosten_usd: gesamt_kosten,
            },
        );

        for (turn_idx, turn) in kap.turns.iter().enumerate() {
            if abbruch.load(Ordering::Relaxed) {
                setze_stand_wenn_aktiv(
                    &stand,
                    &aktiv_abbruch,
                    &abbruch,
                    PodcastJobStand {
                        status: PodcastJobStatus::Abgebrochen,
                        fach: fach.into(),
                        slug: folge.slug.clone(),
                        titel: folge.titel.clone(),
                        kapitel_fertig: kap_idx,
                        kapitel_gesamt,
                        meldung: "Vertonung abgebrochen.".into(),
                        fehler: None,
                        kosten_usd: gesamt_kosten,
                    },
                );
                return Err("Vertonung abgebrochen.".into());
            }
            let stimme_idx = stimmen_plan[kap_idx][turn_idx];
            let audio = match synth(stimme_idx, turn).await {
                Ok(a) => a,
                Err(e) => {
                    setze_stand_wenn_aktiv(
                        &stand,
                        &aktiv_abbruch,
                        &abbruch,
                        PodcastJobStand {
                            status: PodcastJobStatus::Fehler,
                            fach: fach.into(),
                            slug: folge.slug.clone(),
                            titel: folge.titel.clone(),
                            kapitel_fertig: kap_idx,
                            kapitel_gesamt,
                            meldung: "Vertonung fehlgeschlagen.".into(),
                            fehler: Some(e.clone()),
                            kosten_usd: gesamt_kosten,
                        },
                    );
                    return Err(e);
                }
            };
            if !rate_gesetzt {
                sample_rate = audio.sample_rate;
                rate_gesetzt = true;
            } else if audio.sample_rate != sample_rate {
                let err = format!(
                    "Abweichende Audio-Abtastrate ({} Hz statt {sample_rate} Hz).",
                    audio.sample_rate
                );
                setze_stand_wenn_aktiv(
                    &stand,
                    &aktiv_abbruch,
                    &abbruch,
                    PodcastJobStand {
                        status: PodcastJobStatus::Fehler,
                        fach: fach.into(),
                        slug: folge.slug.clone(),
                        titel: folge.titel.clone(),
                        kapitel_fertig: kap_idx,
                        kapitel_gesamt,
                        meldung: "Vertonung fehlgeschlagen.".into(),
                        fehler: Some(err.clone()),
                        kosten_usd: gesamt_kosten,
                    },
                );
                return Err(err);
            }
            gesamt_kosten += audio.kosten_usd;
            turn_chunks.push(audio.pcm);
        }
    }

    if abbruch.load(Ordering::Relaxed) {
        setze_stand_wenn_aktiv(
            &stand,
            &aktiv_abbruch,
            &abbruch,
            PodcastJobStand {
                status: PodcastJobStatus::Abgebrochen,
                fach: fach.into(),
                slug: folge.slug.clone(),
                titel: folge.titel.clone(),
                kapitel_fertig: kapitel_gesamt,
                kapitel_gesamt,
                meldung: "Vertonung abgebrochen.".into(),
                fehler: None,
                kosten_usd: gesamt_kosten,
            },
        );
        return Err("Vertonung abgebrochen.".into());
    }

    let wav_fmt = WavFormat {
        sample_rate,
        channels: STANDARD_KANAELE,
    };
    let wav = stiche_pcm_zu_wav(&mut folge.kapitel, &turn_chunks, wav_fmt).map_err(|e| {
        let msg = e.to_string();
        setze_stand_wenn_aktiv(
            &stand,
            &aktiv_abbruch,
            &abbruch,
            PodcastJobStand {
                status: PodcastJobStatus::Fehler,
                fach: fach.into(),
                slug: folge.slug.clone(),
                titel: folge.titel.clone(),
                kapitel_fertig: kapitel_gesamt,
                kapitel_gesamt,
                meldung: "Audio-Zusammenbau fehlgeschlagen.".into(),
                fehler: Some(msg.clone()),
                kosten_usd: gesamt_kosten,
            },
        );
        msg
    })?;

    let audio_datei = format!("{}.wav", folge.slug);
    let audio_pfad = folge_audio_pfad(basis, &audio_datei).map_err(|e| {
        setze_fehler_oder_abbruch(kapitel_gesamt, "Audio-Pfad ungültig.", e, gesamt_kosten)
    })?;
    lern_core::atomic::write_atomic(&audio_pfad, &wav).map_err(|e| {
        setze_fehler_oder_abbruch(
            kapitel_gesamt,
            "Audio konnte nicht gespeichert werden.",
            format!("Podcast-Audio konnte nicht gespeichert werden: {e}"),
            gesamt_kosten,
        )
    })?;

    folge.audio_datei = Some(audio_datei);
    folge.dauer_s = folge.kapitel.last().map(|k| k.ende_s).unwrap_or(0.0);
    speichere_folge(basis, &folge).map_err(|e| {
        setze_fehler_oder_abbruch(
            kapitel_gesamt,
            "Podcast-Folge konnte nicht gespeichert werden.",
            e.to_string(),
            gesamt_kosten,
        )
    })?;

    setze_stand_wenn_aktiv(
        &stand,
        &aktiv_abbruch,
        &abbruch,
        PodcastJobStand {
            status: PodcastJobStatus::Fertig,
            fach: fach.into(),
            slug: folge.slug.clone(),
            titel: folge.titel.clone(),
            kapitel_fertig: kapitel_gesamt,
            kapitel_gesamt,
            meldung: "Podcast-Folge fertig.".into(),
            fehler: None,
            kosten_usd: gesamt_kosten,
        },
    );
    Ok(folge)
}

async fn gemini_key(app: &tauri::AppHandle) -> Result<String, String> {
    let alle = verbindungen::lade_aus(&daten_ordner(app)?)?;
    for v in alle.verbindungen.iter().filter(|v| v.art == ART_GOOGLE_API) {
        if let Some(k) = verbindungen::key(v, false).await? {
            if !k.trim().is_empty() {
                return Ok(k);
            }
        }
    }
    Err("Kein Gemini-API-Schlüssel hinterlegt. Bitte unter Einstellungen › Verbindungen & MCP eintragen.".into())
}

async fn elevenlabs_client(app: &tauri::AppHandle) -> Result<ElevenLabs, String> {
    let alle = verbindungen::lade_aus(&daten_ordner(app)?)?;
    let v = alle
        .verbindungen
        .into_iter()
        .find(|v| v.art == ART_ELEVENLABS)
        .ok_or_else(|| {
            "Kein ElevenLabs-Zugang hinterlegt. Bitte unter Einstellungen › Verbindungen & MCP eintragen."
                .to_string()
        })?;
    let key = verbindungen::key(&v, false)
        .await?
        .filter(|k| !k.trim().is_empty())
        .ok_or_else(|| "Für ElevenLabs liegt kein API-Schlüssel im Schlüsselbund.".to_string())?;
    ElevenLabs::neu(&key, ElevenLabsKonfig::default()).map_err(|e| e.to_string())
}

/// Optional LLM pass for Stage 1 script drafting when a text model connection exists.
/// Returns `Ok(None)` when no model connection is configured so callers fall back cleanly.
async fn versuche_ki_skript(
    app: &tauri::AppHandle,
    vault: &Vault,
    tutor: &crate::tutor::TutorState,
    auftrag: &SkriptAuftrag,
    inhalte: &[QuellInhalt],
) -> Result<Vec<PodcastKapitel>, String> {
    let v = verbindungen::fuer_schnell(app)?;
    let modell = if v.modelle.schnell.trim().is_empty() {
        v.modelle.normal.clone()
    } else {
        v.modelle.schnell.clone()
    };
    let motor = verbindungen::motor_fuer(app, tutor, &v, modell, "low", 4000, false).await?;
    let quellen_text = inhalte
        .iter()
        .enumerate()
        .map(|(i, q)| format!("{}. {}: {}", i + 1, q.titel, q.text))
        .collect::<Vec<_>>()
        .join("\n");
    let pause_hinweis = if auftrag.format == PodcastFormat::PruefungsDrill {
        "Setze nach jedem Frage-Turn `\"pause_nach_s\": 7.0`."
    } else {
        "Nutze `\"pause_nach_s\": null` oder lass es weg."
    };
    let prompt = format!(
        "Erstelle ein strukturiertes Podcast-Skript auf Sprache `{}` im Format `{:?}` \
         (Länge `{:?}`, Tiefe `{:?}`).\n\
         Antworte ausschließlich mit einem JSON-Array von Kapiteln:\n\
         [{{\"titel\":\"...\",\"turns\":[{{\"sprecher\":\"Moderator\",\"text\":\"...\",\"pause_nach_s\":null}}]}}]\n\
         {pause_hinweis}\n\
         Wunsch: {}\n\
         Quellen:\n{quellen_text}",
        auftrag.sprache,
        auftrag.format,
        auftrag.laenge,
        auftrag.tiefe,
        auftrag.wunsch.as_deref().unwrap_or("—")
    );
    let mut text = String::new();
    let mut warnungen = Vec::new();
    let bitte = lern_core::dialog::Bitte {
        system: "Du bist Redakteur für ruhige, klare Lern-Podcasts. Antworte nur mit validem JSON."
            .into(),
        nachrichten: vec![lern_core::dialog::Nachricht::nutzer(prompt)],
        werkzeuge: Vec::new(),
        wahl: lern_core::dialog::Wahl::Auto,
    };
    bezahlt(
        &motor,
        vault,
        "podcast_skript",
        1,
        None,
        &bitte,
        &mut |teil: &str| text.push_str(teil),
        &mut warnungen,
    )
    .await
    .map_err(|e| e.to_string())?;
    parse_skript_antwort(&text)
}

#[tauri::command]
pub async fn podcast_folgen_liste(
    state: State<'_, AppState>,
    fach: String,
) -> Result<Vec<PodcastFolge>, String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &fach)?;
    liste_folgen(&basis).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn podcast_folge_laden(
    state: State<'_, AppState>,
    fach: String,
    slug: String,
) -> Result<PodcastFolge, String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &fach)?;
    lade_folge(&basis, &slug).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn podcast_quellen_liste(
    state: State<'_, AppState>,
    fach: String,
) -> Result<Vec<PodcastQuelle>, String> {
    let vault = aktueller_vault(&state)?;
    quellen_fuer_fach(&vault, &fach)
}

#[tauri::command]
pub async fn podcast_skript_entwurf(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, crate::tutor::TutorState>,
    auftrag: SkriptAuftrag,
) -> Result<SkriptEntwurfErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &auftrag.fach)?;
    let inhalte = lade_quell_inhalte(&vault, &auftrag);
    let mut folge = entwurf_lokal(&auftrag, &inhalte);

    let hinweis = match versuche_ki_skript(&app, &vault, &tutor, &auftrag, &inhalte).await {
        Ok(kapitel) => {
            folge.kapitel = kapitel;
            None
        }
        Err(grund) => {
            let kurz = kuerze(&grund, 160);
            Some(format!(
                "KI-Entwurf nicht verfügbar ({kurz}) — lokaler Entwurf aus deinen Quellen erstellt. Du kannst jeden Abschnitt bearbeiten."
            ))
        }
    };

    let vorschau = schaetze_vorschau(&folge.kapitel, folge.anbieter, 1.0);
    folge.dauer_s = vorschau.dauer_s;
    speichere_folge(&basis, &folge).map_err(|e| e.to_string())?;

    Ok(SkriptEntwurfErgebnis {
        folge,
        vorschau: vorschau.into(),
        hinweis,
    })
}

#[tauri::command]
pub async fn podcast_vorschau_berechnen(
    kapitel: Vec<PodcastKapitel>,
    anbieter: PodcastAnbieter,
) -> Result<KostenVorschauDto, String> {
    Ok(schaetze_vorschau(&kapitel, anbieter, 1.0).into())
}

#[tauri::command]
pub async fn podcast_audio_starten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    podcast_state: State<'_, PodcastState>,
    fach: String,
    folge: PodcastFolge,
) -> Result<PodcastJobStand, String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &fach)?;
    pruefe_slug(&folge.slug).map_err(|e| e.to_string())?;
    // Save script right away so it stays readable even if key check fails.
    speichere_folge(&basis, &folge).map_err(|e| e.to_string())?;

    // Check credentials before spawning so missing keys return an immediate actionable error.
    let gemini = match folge.anbieter {
        PodcastAnbieter::GeminiTts => Some(
            GeminiTtsClient::neu(&gemini_key(&app).await?, GeminiTtsKonfig::default())
                .map_err(|e| e.to_string())?,
        ),
        PodcastAnbieter::ElevenLabs => None,
    };
    let elevenlabs = match folge.anbieter {
        PodcastAnbieter::ElevenLabs => Some(elevenlabs_client(&app).await?),
        PodcastAnbieter::GeminiTts => None,
    };

    let abbruch = Arc::new(AtomicBool::new(false));
    let kapitel_gesamt = folge.kapitel.len();
    let start_stand = PodcastJobStand {
        status: PodcastJobStatus::Laeuft,
        fach: fach.clone(),
        slug: folge.slug.clone(),
        titel: folge.titel.clone(),
        kapitel_fertig: 0,
        kapitel_gesamt,
        meldung: "Vertonung startet …".into(),
        fehler: None,
        kosten_usd: 0.0,
    };
    {
        // Same lock order (`abbruch` -> `stand`) as `setze_stand_wenn_aktiv`.
        let mut guard = podcast_state
            .abbruch
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(alt) = guard.replace(abbruch.clone()) {
            alt.store(true, Ordering::Relaxed);
        }
        *podcast_state
            .stand
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(start_stand.clone());
    }

    let aktiv_abbruch_arc = podcast_state.abbruch.clone();
    let stand_arc = podcast_state.stand.clone();
    let sprache = folge.sprache.clone();
    let el_voices = [
        std::env::var("BRAINFOG_ELEVENLABS_VOICE_A")
            .unwrap_or_else(|_| "21m00Tcm4TlvDq8ikWAM".into()),
        std::env::var("BRAINFOG_ELEVENLABS_VOICE_B")
            .unwrap_or_else(|_| "AZnzlk1XvdvUeBnXmlld".into()),
    ];

    tokio::spawn(async move {
        let _ = synthetisiere_folge_mit(
            &basis,
            &fach,
            folge,
            abbruch,
            aktiv_abbruch_arc,
            stand_arc,
            move |stimme_idx, turn| {
                let gemini = gemini.clone();
                let elevenlabs = elevenlabs.clone();
                let vault = vault.clone();
                let sprache = sprache.clone();
                let el_voices = el_voices.clone();
                let sprecher = turn.sprecher.clone();
                let text = turn.text.clone();
                async move {
                    if let Some(client) = gemini {
                        let stimme = GEMINI_TTS_STANDARD_STIMMEN[stimme_idx % 2];
                        let audio = client
                            .synthetisiere_bezahlt(
                                &vault,
                                &[DialogTurn {
                                    sprecher: sprecher.clone(),
                                    text,
                                }],
                                &[SprecherStimme {
                                    sprecher,
                                    stimme: stimme.into(),
                                }],
                            )
                            .await
                            .map_err(|e| e.to_string())?;
                        Ok(TurnAudio {
                            pcm: audio.bytes,
                            sample_rate: audio.sample_rate.unwrap_or(STANDARD_SAMPLE_RATE),
                            kosten_usd: audio.kosten_usd,
                        })
                    } else if let Some(client) = elevenlabs {
                        let voice_id = el_voices[stimme_idx % 2].clone();
                        let audio = elevenlabs_dialogue_synthetisieren_bezahlt(
                            &client,
                            &vault,
                            &[ElevenLabsDialogTurn {
                                text,
                                voice_id,
                                faktor: 1.0,
                            }],
                            &sprache,
                        )
                        .await
                        .map_err(|e| e.to_string())?;
                        Ok(TurnAudio {
                            pcm: audio.bytes,
                            sample_rate: audio.sample_rate.unwrap_or(STANDARD_SAMPLE_RATE),
                            kosten_usd: audio.kosten_usd,
                        })
                    } else {
                        Err("Kein TTS-Anbieter konfiguriert.".into())
                    }
                }
            },
        )
        .await;
    });

    Ok(start_stand)
}

#[tauri::command]
pub async fn podcast_job_stand(
    podcast_state: State<'_, PodcastState>,
) -> Result<Option<PodcastJobStand>, String> {
    Ok(podcast_state
        .stand
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone())
}

#[tauri::command]
pub async fn podcast_job_abbrechen(podcast_state: State<'_, PodcastState>) -> Result<(), String> {
    if let Some(flag) = podcast_state
        .abbruch
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
    {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub async fn podcast_fortschritt_speichern(
    state: State<'_, AppState>,
    fach: String,
    slug: String,
    gehoert_s: f64,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &fach)?;
    fortschritt_aktualisieren(&basis, &slug, gehoert_s)?;
    Ok(())
}

#[tauri::command]
pub async fn podcast_lesezeichen_hinzufuegen(
    state: State<'_, AppState>,
    fach: String,
    slug: String,
    zeit_s: f64,
    zitat: String,
    frage: Option<String>,
) -> Result<PodcastFolge, String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &fach)?;
    lesezeichen_hinzufuegen_in(&basis, &slug, zeit_s, &zitat, frage.as_deref())
}

#[tauri::command]
pub async fn podcast_lesezeichen_loeschen(
    state: State<'_, AppState>,
    fach: String,
    slug: String,
    lesezeichen_id: String,
) -> Result<PodcastFolge, String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &fach)?;
    lesezeichen_loeschen_in(&basis, &slug, &lesezeichen_id)
}

#[tauri::command]
pub async fn podcast_audio_pfad(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    fach: String,
    slug: String,
) -> Result<Option<String>, String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &fach)?;
    let folge = lade_folge(&basis, &slug).map_err(|e| e.to_string())?;
    let Some(audio) = folge.audio_datei.as_deref() else {
        return Ok(None);
    };
    let pfad = folge_audio_pfad(&basis, audio)?;
    if !pfad.is_file() {
        return Ok(None);
    }
    app.asset_protocol_scope()
        .allow_file(&pfad)
        .map_err(|e| e.to_string())?;
    Ok(Some(pfad.to_string_lossy().into_owned()))
}

/// Appends `.wav` to a bare filename returned by Linux GTK/rfd save dialogs when no extension was
/// typed. Leaves existing extensions, directories and hidden dotfiles untouched so `exportiere_audio`
/// keeps rejecting non-`.wav` and `.wav` dotfile paths.
fn ergaenze_wav_endung(mut pfad: PathBuf) -> PathBuf {
    if !pfad.is_dir()
        && pfad.extension().is_none()
        && pfad
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| !n.is_empty() && !n.starts_with('.'))
    {
        pfad.set_extension("wav");
    }
    pfad
}

#[tauri::command]
pub async fn podcast_exportieren(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    fach: String,
    slug: String,
) -> Result<Option<ExportErgebnis>, String> {
    pruefe_slug(&slug).map_err(|e| e.to_string())?;
    let slug_pruef = slug.clone();
    let basis = crate::with_vault_blocking(&state, move |vault| {
        let basis = podcast_basis_ordner(vault.root(), &fach)?;
        pruefe_exportierbares_audio(&basis, &slug_pruef)?;
        Ok(basis)
    })
    .await?;

    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Podcast exportieren")
        .set_file_name(format!("{slug}.wav"))
        .add_filter("WAV-Audio", &["wav"]);
    #[cfg(desktop)]
    if let Some(fenster) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&fenster);
    }
    dialog.save_file(move |auswahl| {
        let _ = tx.send(auswahl);
    });
    let auswahl = rx
        .await
        .map_err(|_| "Export-Dialog wurde unerwartet geschlossen.".to_string())?;
    let ziel = match auswahl {
        Some(pfad) => Some(
            pfad.into_path()
                .map_err(|_| "Ungültiger Export-Pfad.".to_string())?,
        ),
        None => None,
    };
    exportiere_audio_fuer_auswahl(basis, slug, ziel).await
}

#[tauri::command]
pub async fn podcast_loeschen(
    state: State<'_, AppState>,
    fach: String,
    slug: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let basis = podcast_basis_ordner(vault.root(), &fach)?;
    loesche_folge_und_audio(&basis, &slug)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn auftrag(format: PodcastFormat) -> SkriptAuftrag {
        SkriptAuftrag {
            fach: "optik-1".into(),
            titel: Some("Beugung".into()),
            quellen: vec!["thema:1".into()],
            format,
            laenge: PodcastLaenge::Kurz,
            tiefe: PodcastTiefe::Pruefungsniveau,
            sprache: "de".into(),
            anbieter: PodcastAnbieter::GeminiTts,
            wunsch: Some("anschaulich".into()),
        }
    }

    fn pcm_ton(frames: usize, wert: i16) -> Vec<u8> {
        let mut out = Vec::with_capacity(frames * 2);
        for _ in 0..frames {
            out.extend_from_slice(&wert.to_le_bytes());
        }
        out
    }

    #[test]
    fn basis_ordner_stays_under_lern_podcasts_and_rejects_empty() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = podcast_basis_ordner(dir.path(), "Optik_1").unwrap();
        assert!(pfad.ends_with(".lern/podcasts/optik_1"));
        assert!(podcast_basis_ordner(dir.path(), "   ").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn basis_ordner_rejects_symlinked_cache() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(LERN_ORDNER)).unwrap();
        std::os::unix::fs::symlink(
            outside.path(),
            dir.path().join(LERN_ORDNER).join(PODCASTS_CACHE_ORDNER),
        )
        .unwrap();
        assert!(podcast_basis_ordner(dir.path(), "optik").is_err());
    }

    #[test]
    fn entwurf_lokal_supports_all_formats_and_sets_drill_silence() {
        let inhalte = vec![QuellInhalt {
            titel: "Einzelspalt".into(),
            text: "Minimum bei b sin alpha = n lambda.".into(),
        }];

        let g = entwurf_lokal(&auftrag(PodcastFormat::Gespraech), &inhalte);
        assert_eq!(g.kapitel[0].turns.len(), 2);
        assert_eq!(g.kapitel[0].turns[0].pause_nach_s, None);

        let b = entwurf_lokal(&auftrag(PodcastFormat::Briefing), &inhalte);
        assert_eq!(b.kapitel[0].turns.len(), 1);

        let d = entwurf_lokal(&auftrag(PodcastFormat::PruefungsDrill), &inhalte);
        assert_eq!(d.kapitel[0].turns.len(), 2);
        assert_eq!(
            d.kapitel[0].turns[0].pause_nach_s,
            Some(DRILL_STILLE_STANDARD_S)
        );
        let v = schaetze_vorschau(&d.kapitel, PodcastAnbieter::GeminiTts, 1.0);
        assert!((v.stille_s - DRILL_STILLE_STANDARD_S).abs() < 1e-9);
    }

    #[test]
    fn parse_skript_antwort_accepts_fenced_json_and_rejects_empty() {
        let json = "```json\n[{\"titel\":\"K1\",\"turns\":[{\"sprecher\":\"A\",\"text\":\"Hallo\"}]}]\n```";
        let kap = parse_skript_antwort(json).unwrap();
        assert_eq!(kap.len(), 1);
        assert_eq!(kap[0].turns[0].text, "Hallo");
        assert!(parse_skript_antwort("[]").is_err());
        assert!(parse_skript_antwort("kein json").is_err());
    }

    #[tokio::test]
    async fn synthetisiere_folge_mit_stitches_wav_with_silence_and_updates_progress() {
        let dir = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir.path(), "optik").unwrap();
        let folge = entwurf_lokal(
            &auftrag(PodcastFormat::PruefungsDrill),
            &[QuellInhalt {
                titel: "Einzelspalt".into(),
                text: "Antworttext.".into(),
            }],
        );
        let stand = Arc::new(Mutex::new(None));
        let abbruch = Arc::new(AtomicBool::new(false));
        let aktiv_abbruch = Arc::new(Mutex::new(Some(abbruch.clone())));

        let fertig = synthetisiere_folge_mit(
            &basis,
            "optik",
            folge.clone(),
            abbruch,
            aktiv_abbruch,
            stand.clone(),
            |_idx, _turn| async {
                Ok(TurnAudio {
                    pcm: pcm_ton(1_000, 123),
                    sample_rate: 1_000,
                    kosten_usd: 0.001,
                })
            },
        )
        .await
        .unwrap();

        assert!(fertig.audio_datei.is_some());
        // 1.0 s + 7.0 s drill silence + 1.0 s = 9.0 s
        assert!((fertig.dauer_s - 9.0).abs() < 1e-9);
        assert!((fertig.kapitel[0].turns[0].start_s - 0.0).abs() < 1e-9);
        assert!((fertig.kapitel[0].turns[0].ende_s - 1.0).abs() < 1e-9);
        assert!((fertig.kapitel[0].turns[1].start_s - 8.0).abs() < 1e-9);
        assert!((fertig.kapitel[0].turns[1].ende_s - 9.0).abs() < 1e-9);

        let st = stand.lock().unwrap().clone().unwrap();
        assert_eq!(st.status, PodcastJobStatus::Fertig);
        assert!((st.kosten_usd - 0.002).abs() < 1e-9);

        // Progress & bookmarks persist
        let f2 = fortschritt_aktualisieren(&basis, &fertig.slug, 4.5).unwrap();
        assert!((f2.gehoert_s - 4.5).abs() < 1e-9);
        let f3 =
            lesezeichen_hinzufuegen_in(&basis, &fertig.slug, 4.5, "Zitat", Some("Frage?")).unwrap();
        assert_eq!(f3.lesezeichen.len(), 1);
        let lz_id = f3.lesezeichen[0].id.to_string();
        let f4 = lesezeichen_loeschen_in(&basis, &fertig.slug, &lz_id).unwrap();
        assert!(f4.lesezeichen.is_empty());

        // Export copies real WAV file
        let export_ziel = dir.path().join("export").join("folge.wav");
        let exp = exportiere_audio(&basis, &fertig.slug, &export_ziel).unwrap();
        assert_eq!(exp.format, "wav");
        assert!(export_ziel.is_file());
        assert_eq!(std::fs::metadata(&export_ziel).unwrap().len(), exp.bytes);

        // Delete removes both metadata and audio
        let audio_pfad = basis.join(ORDNER).join(fertig.audio_datei.unwrap());
        assert!(audio_pfad.is_file());
        loesche_folge_und_audio(&basis, &fertig.slug).unwrap();
        assert!(!audio_pfad.exists());
        assert!(liste_folgen(&basis).unwrap().is_empty());
    }

    #[tokio::test]
    async fn synthetisiere_folge_mit_preserves_script_on_error_and_cancellation() {
        let dir = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir.path(), "optik").unwrap();
        let folge = entwurf_lokal(
            &auftrag(PodcastFormat::Briefing),
            &[QuellInhalt {
                titel: "Test".into(),
                text: "Text".into(),
            }],
        );
        let stand = Arc::new(Mutex::new(None));

        // 1. Error preserves script JSON without audio
        let abbruch_err = Arc::new(AtomicBool::new(false));
        let aktiv_err = Arc::new(Mutex::new(Some(abbruch_err.clone())));
        let res = synthetisiere_folge_mit(
            &basis,
            "optik",
            folge.clone(),
            abbruch_err,
            aktiv_err,
            stand.clone(),
            |_idx, _turn| async { Err("Kein TTS-Key".into()) },
        )
        .await;
        assert!(res.is_err());
        let st = stand.lock().unwrap().clone().unwrap();
        assert_eq!(st.status, PodcastJobStatus::Fehler);
        assert!(lade_folge(&basis, &folge.slug)
            .unwrap()
            .audio_datei
            .is_none());

        // 2. Cancelled before start
        let abbruch_cancel = Arc::new(AtomicBool::new(true));
        let aktiv_cancel = Arc::new(Mutex::new(Some(abbruch_cancel.clone())));
        let res_cancel = synthetisiere_folge_mit(
            &basis,
            "optik",
            folge.clone(),
            abbruch_cancel,
            aktiv_cancel,
            stand.clone(),
            |_idx, _turn| async {
                Ok(TurnAudio {
                    pcm: pcm_ton(10, 0),
                    sample_rate: 1_000,
                    kosten_usd: 0.0,
                })
            },
        )
        .await;
        assert!(res_cancel.is_err());
        assert_eq!(
            stand.lock().unwrap().clone().unwrap().status,
            PodcastJobStatus::Abgebrochen
        );
    }

    #[test]
    fn stimmen_index_keeps_briefing_single_voice_and_maps_speakers_consistently() {
        let turn = |sprecher: &str| SprecherTurn {
            sprecher: sprecher.into(),
            text: "x".into(),
            start_s: 0.0,
            ende_s: 0.0,
            pause_nach_s: None,
        };
        let kapitel = vec![
            PodcastKapitel {
                titel: "K1".into(),
                start_s: 0.0,
                ende_s: 0.0,
                turns: vec![turn("Moderator"), turn("Erklaerer")],
            },
            PodcastKapitel {
                titel: "K2".into(),
                start_s: 0.0,
                ende_s: 0.0,
                turns: vec![turn("Erklaerer"), turn(" moderator "), turn("Moderator")],
            },
        ];

        assert_eq!(
            stimmen_index_fuer_turns(PodcastFormat::Briefing, &kapitel),
            vec![vec![0, 0], vec![0, 0, 0]]
        );
        assert_eq!(
            stimmen_index_fuer_turns(PodcastFormat::Gespraech, &kapitel),
            vec![vec![0, 1], vec![1, 0, 0]]
        );
        assert_eq!(
            stimmen_index_fuer_turns(PodcastFormat::PruefungsDrill, &kapitel),
            vec![vec![0, 1], vec![1, 0, 0]]
        );
    }

    #[tokio::test]
    async fn superseded_job_does_not_overwrite_newer_job_status() {
        let dir = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir.path(), "optik").unwrap();
        let folge_a = entwurf_lokal(
            &auftrag(PodcastFormat::Briefing),
            &[QuellInhalt {
                titel: "Folge A".into(),
                text: "A".into(),
            }],
        );
        let folge_b = entwurf_lokal(
            &auftrag(PodcastFormat::Briefing),
            &[QuellInhalt {
                titel: "Folge B".into(),
                text: "B".into(),
            }],
        );

        let stand = Arc::new(Mutex::new(None));
        let abbruch_a = Arc::new(AtomicBool::new(false));
        let aktiv_abbruch = Arc::new(Mutex::new(Some(abbruch_a.clone())));
        let gestartet = Arc::new(tokio::sync::Notify::new());
        let weiter = Arc::new(tokio::sync::Notify::new());

        let g_clone = gestartet.clone();
        let w_clone = weiter.clone();
        let basis_a = basis.clone();
        let stand_a = stand.clone();
        let aktiv_a = aktiv_abbruch.clone();
        let flag_a = abbruch_a.clone();
        let task_a = tokio::spawn(async move {
            synthetisiere_folge_mit(
                &basis_a,
                "optik",
                folge_a,
                flag_a,
                aktiv_a,
                stand_a,
                move |_idx, _turn| {
                    let g = g_clone.clone();
                    let w = w_clone.clone();
                    async move {
                        g.notify_one();
                        w.notified().await;
                        Ok(TurnAudio {
                            pcm: pcm_ton(10, 0),
                            sample_rate: 1_000,
                            kosten_usd: 0.0,
                        })
                    }
                },
            )
            .await
        });

        gestartet.notified().await;

        // Start newer job B, superseding and cancelling job A.
        let abbruch_b = Arc::new(AtomicBool::new(false));
        let stand_b = PodcastJobStand {
            status: PodcastJobStatus::Laeuft,
            fach: "optik".into(),
            slug: folge_b.slug.clone(),
            titel: folge_b.titel.clone(),
            kapitel_fertig: 0,
            kapitel_gesamt: 1,
            meldung: "Job B läuft".into(),
            fehler: None,
            kosten_usd: 0.0,
        };
        {
            let mut guard = aktiv_abbruch.lock().unwrap();
            if let Some(alt) = guard.replace(abbruch_b) {
                alt.store(true, Ordering::Relaxed);
            }
            *stand.lock().unwrap() = Some(stand_b.clone());
        }

        // Release job A; it sees cancellation and exits, without touching job B's status.
        weiter.notify_one();
        let res_a = task_a.await.unwrap();
        assert!(res_a.is_err());

        let aktuell = stand.lock().unwrap().clone().unwrap();
        assert_eq!(aktuell.slug, folge_b.slug);
        assert_eq!(aktuell.status, PodcastJobStatus::Laeuft);
    }

    #[tokio::test]
    async fn synthetisiere_folge_mit_sets_fehler_status_on_write_and_slug_errors() {
        let dir = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir.path(), "optik").unwrap();
        let folge = entwurf_lokal(
            &auftrag(PodcastFormat::Briefing),
            &[QuellInhalt {
                titel: "Schreibfehler".into(),
                text: "Text".into(),
            }],
        );
        let laeuft = |slug: &str| PodcastJobStand {
            status: PodcastJobStatus::Laeuft,
            fach: "optik".into(),
            slug: slug.into(),
            titel: "Schreibfehler".into(),
            kapitel_fertig: 0,
            kapitel_gesamt: 1,
            meldung: "Vertonung startet …".into(),
            fehler: None,
            kosten_usd: 0.0,
        };

        // 1. Invalid slug fails before synthesis and clears `laeuft`.
        let mut bad_slug = folge.clone();
        bad_slug.slug = "../ungueltig".into();
        let stand = Arc::new(Mutex::new(Some(laeuft(&bad_slug.slug))));
        let abbruch = Arc::new(AtomicBool::new(false));
        let aktiv = Arc::new(Mutex::new(Some(abbruch.clone())));
        let res = synthetisiere_folge_mit(
            &basis,
            "optik",
            bad_slug,
            abbruch,
            aktiv,
            stand.clone(),
            |_idx, _turn| async { unreachable!("must fail before synthesis") },
        )
        .await;
        assert!(res.is_err());
        let st = stand.lock().unwrap().clone().unwrap();
        assert_eq!(st.status, PodcastJobStatus::Fehler);
        assert!(st.fehler.is_some());

        // 2. Failing WAV write clears `laeuft` and records error details.
        let audio_blocker = basis.join(ORDNER).join(format!("{}.wav", folge.slug));
        std::fs::create_dir_all(audio_blocker.join("nicht-leer")).unwrap();
        let stand = Arc::new(Mutex::new(Some(laeuft(&folge.slug))));
        let abbruch = Arc::new(AtomicBool::new(false));
        let aktiv = Arc::new(Mutex::new(Some(abbruch.clone())));
        let res = synthetisiere_folge_mit(
            &basis,
            "optik",
            folge.clone(),
            abbruch,
            aktiv,
            stand.clone(),
            |_idx, _turn| async {
                Ok(TurnAudio {
                    pcm: pcm_ton(100, 1),
                    sample_rate: 1_000,
                    kosten_usd: 0.001,
                })
            },
        )
        .await;
        assert!(res.is_err());
        let st = stand.lock().unwrap().clone().unwrap();
        assert_eq!(st.status, PodcastJobStatus::Fehler);
        assert!(st
            .fehler
            .as_deref()
            .unwrap_or("")
            .contains("konnte nicht gespeichert werden"));
        assert!((st.kosten_usd - 0.001).abs() < 1e-9);
    }

    #[test]
    fn fach_ordner_slug_normalizes_and_rejects_unusable_names() {
        assert_eq!(fach_ordner_slug("Optik_1").unwrap(), "optik_1");
        assert_eq!(
            fach_ordner_slug("  Optik 1 / Wellen ").unwrap(),
            "optik-1-wellen"
        );
        let sanitized = fach_ordner_slug("../geheim").unwrap();
        assert!(!sanitized.contains("..") && !sanitized.contains('/'));
        assert!(fach_ordner_slug("").is_err());
        assert!(fach_ordner_slug("   ").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn symlink_guards_block_nested_dirs_audio_file_and_export_target() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();

        // Symlinked `.lern` root is rejected.
        std::os::unix::fs::symlink(outside.path(), dir.path().join(LERN_ORDNER)).unwrap();
        assert!(podcast_basis_ordner(dir.path(), "optik").is_err());

        // Symlinked subject Podcasts folder is rejected.
        let dir2 = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir2.path(), "optik").unwrap();
        std::fs::create_dir_all(&basis).unwrap();
        std::os::unix::fs::symlink(outside.path(), basis.join(ORDNER)).unwrap();
        assert!(podcast_basis_ordner(dir2.path(), "optik").is_err());

        // Symlinked audio file inside Podcasts/ is rejected.
        let dir3 = tempfile::tempdir().unwrap();
        let basis3 = podcast_basis_ordner(dir3.path(), "optik").unwrap();
        std::fs::create_dir_all(basis3.join(ORDNER)).unwrap();
        let outside_wav = outside.path().join("fremd.wav");
        std::fs::write(&outside_wav, b"RIFF").unwrap();
        std::os::unix::fs::symlink(&outside_wav, basis3.join(ORDNER).join("folge.wav")).unwrap();
        assert!(folge_audio_pfad(&basis3, "folge.wav").is_err());
        assert!(folge_audio_pfad(&basis3, "../folge.wav").is_err());

        // Symlinked export destination is rejected before reading/writing.
        let folge = entwurf_lokal(
            &auftrag(PodcastFormat::Briefing),
            &[QuellInhalt {
                titel: "Export".into(),
                text: "Text".into(),
            }],
        );
        speichere_folge(&basis3, &folge).unwrap();
        let ziel_link = dir3.path().join("ziel.wav");
        std::os::unix::fs::symlink(&outside_wav, &ziel_link).unwrap();
        assert!(exportiere_audio(&basis3, &folge.slug, &ziel_link).is_err());
    }

    #[test]
    fn progress_bookmarks_export_and_delete_validate_inputs() {
        let dir = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir.path(), "optik").unwrap();
        let mut folge = entwurf_lokal(
            &auftrag(PodcastFormat::Briefing),
            &[QuellInhalt {
                titel: "Validierung".into(),
                text: "Text".into(),
            }],
        );
        folge.dauer_s = 12.0;
        speichere_folge(&basis, &folge).unwrap();

        // Progress rejects negative / non-finite and clamps to dauer_s.
        assert!(fortschritt_aktualisieren(&basis, &folge.slug, -0.1).is_err());
        assert!(fortschritt_aktualisieren(&basis, &folge.slug, f64::NAN).is_err());
        assert!(fortschritt_aktualisieren(&basis, &folge.slug, f64::INFINITY).is_err());
        let clamped = fortschritt_aktualisieren(&basis, &folge.slug, 99.0).unwrap();
        assert!((clamped.gehoert_s - 12.0).abs() < 1e-9);

        // Bookmarks reject invalid timestamps / IDs and normalize whitespace.
        assert!(lesezeichen_hinzufuegen_in(&basis, &folge.slug, -1.0, "x", None).is_err());
        assert!(lesezeichen_hinzufuegen_in(&basis, &folge.slug, f64::NAN, "x", None).is_err());
        let mit_lz =
            lesezeichen_hinzufuegen_in(&basis, &folge.slug, 3.0, "  Zitat  ", Some("   ")).unwrap();
        assert_eq!(mit_lz.lesezeichen[0].zitat, "Zitat");
        assert_eq!(mit_lz.lesezeichen[0].frage, None);
        assert!(lesezeichen_loeschen_in(&basis, &folge.slug, "keine-ulid").is_err());
        let unveraendert =
            lesezeichen_loeschen_in(&basis, &folge.slug, &Id::new().to_string()).unwrap();
        assert_eq!(unveraendert.lesezeichen.len(), 1);

        // Export rejects empty path, NUL byte, missing audio_datei, and missing file on disk.
        assert!(exportiere_audio(&basis, &folge.slug, Path::new("")).is_err());
        assert!(exportiere_audio(&basis, &folge.slug, Path::new("a\0b.wav")).is_err());
        let export_ziel = dir.path().join("out.wav");
        let no_audio = exportiere_audio(&basis, &folge.slug, &export_ziel).unwrap_err();
        assert!(no_audio.contains("noch kein Audio"), "{no_audio}");

        let mut mit_fehlendem_audio = lade_folge(&basis, &folge.slug).unwrap();
        mit_fehlendem_audio.audio_datei = Some(format!("{}.wav", folge.slug));
        speichere_folge(&basis, &mit_fehlendem_audio).unwrap();
        let missing_file = exportiere_audio(&basis, &folge.slug, &export_ziel).unwrap_err();
        assert!(missing_file.contains("fehlt im Cache"), "{missing_file}");

        // Delete rejects invalid slugs.
        assert!(loesche_folge_und_audio(&basis, "../bad").is_err());
    }

    #[test]
    fn parse_skript_entwurf_kuerze_and_quellen_edge_cases() {
        // Plain ``` fence and raw JSON work; chapters without any turns are rejected.
        let plain =
            "```\n[{\"titel\":\"K1\",\"turns\":[{\"sprecher\":\"A\",\"text\":\"Hi\"}]}]\n```";
        assert_eq!(parse_skript_antwort(plain).unwrap().len(), 1);
        assert!(parse_skript_antwort("[{\"titel\":\"K1\",\"turns\":[]}]").is_err());

        // Blank title/language and empty sources fall back cleanly.
        let mut leer_auftrag = auftrag(PodcastFormat::Briefing);
        leer_auftrag.titel = Some("   ".into());
        leer_auftrag.sprache = "  ".into();
        let f = entwurf_lokal(&leer_auftrag, &[]);
        assert_eq!(f.titel, "Neue Podcast-Folge");
        assert_eq!(f.sprache, "de");
        assert_eq!(f.kapitel.len(), 1);

        // kuerze collapses whitespace and slices UTF-8 safely on char boundaries.
        assert_eq!(kuerze("  a\n\tb  ", 10), "a b");
        assert_eq!(kuerze("äöüß", 3), "äöü…");

        // quellen_fuer_fach rejects non-ULID subject IDs.
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        assert!(quellen_fuer_fach(&vault, "keine-ulid").is_err());
    }

    #[tokio::test]
    async fn synthetisiere_folge_mit_rejects_mismatched_sample_rates() {
        let dir = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir.path(), "optik").unwrap();
        let folge = entwurf_lokal(
            &auftrag(PodcastFormat::Gespraech),
            &[QuellInhalt {
                titel: "Rate".into(),
                text: "Text".into(),
            }],
        );
        let stand = Arc::new(Mutex::new(None));
        let abbruch = Arc::new(AtomicBool::new(false));
        let aktiv = Arc::new(Mutex::new(Some(abbruch.clone())));
        let mut zaehler = 0usize;

        let err = synthetisiere_folge_mit(
            &basis,
            "optik",
            folge,
            abbruch,
            aktiv,
            stand.clone(),
            move |_idx, _turn| {
                zaehler += 1;
                let rate = if zaehler == 1 { 1_000 } else { 2_000 };
                async move {
                    Ok(TurnAudio {
                        pcm: pcm_ton(10, 1),
                        sample_rate: rate,
                        kosten_usd: 0.001,
                    })
                }
            },
        )
        .await
        .unwrap_err();
        assert!(err.contains("Abweichende Audio-Abtastrate"), "{err}");
        let st = stand.lock().unwrap().clone().unwrap();
        assert_eq!(st.status, PodcastJobStatus::Fehler);
        assert!(st
            .fehler
            .as_deref()
            .unwrap_or("")
            .contains("Abweichende Audio-Abtastrate"));
    }

    #[test]
    fn exportiere_audio_requires_wav_extension_and_exports_case_insensitive_wav() {
        let dir = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir.path(), "optik").unwrap();
        let mut folge = entwurf_lokal(
            &auftrag(PodcastFormat::Briefing),
            &[QuellInhalt {
                titel: "Endung".into(),
                text: "Text".into(),
            }],
        );
        let audio_name = format!("{}.wav", folge.slug);
        let audio_pfad = basis.join(ORDNER).join(&audio_name);
        std::fs::create_dir_all(audio_pfad.parent().unwrap()).unwrap();
        std::fs::write(&audio_pfad, b"RIFFdemoWAVE").unwrap();
        folge.audio_datei = Some(audio_name);
        speichere_folge(&basis, &folge).unwrap();

        let export_dir = dir.path().join("export");
        std::fs::create_dir_all(&export_dir).unwrap();
        for ungueltig in ["out.mp3", "out.sh", "ohne_endung", ".wav", "out.wav.txt"] {
            let ziel = export_dir.join(ungueltig);
            let err = exportiere_audio(&basis, &folge.slug, &ziel).unwrap_err();
            assert!(
                err.contains(".wav"),
                "expected .wav error for {ungueltig}: {err}"
            );
            assert!(!ziel.exists(), "{ungueltig} must not be written");
        }

        let ziel_upper = export_dir.join("FOLGE.WAV");
        let erg = exportiere_audio(&basis, &folge.slug, &ziel_upper).unwrap();
        assert_eq!(erg.format, "wav");
        assert_eq!(erg.bytes, 12);
        assert_eq!(std::fs::read(&ziel_upper).unwrap(), b"RIFFdemoWAVE");

        // Legacy .mp3 metadata must not be copied verbatim into a .wav export file.
        let mp3_name = format!("{}.mp3", folge.slug);
        std::fs::write(basis.join(ORDNER).join(&mp3_name), b"ID3legacy").unwrap();
        folge.audio_datei = Some(mp3_name);
        speichere_folge(&basis, &folge).unwrap();
        let mp3_err = pruefe_exportierbares_audio(&basis, &folge.slug).unwrap_err();
        assert!(mp3_err.contains("WAV"), "{mp3_err}");
        let mp3_ziel = export_dir.join("legacy-out.wav");
        assert!(exportiere_audio(&basis, &folge.slug, &mp3_ziel).is_err());
        assert!(!mp3_ziel.exists());
    }

    #[tokio::test]
    async fn exportiere_audio_fuer_auswahl_handles_cancel_invalid_and_blocking_write() {
        let dir = tempfile::tempdir().unwrap();
        let basis = podcast_basis_ordner(dir.path(), "optik").unwrap();
        let mut folge = entwurf_lokal(
            &auftrag(PodcastFormat::Briefing),
            &[QuellInhalt {
                titel: "Dialog".into(),
                text: "Text".into(),
            }],
        );
        speichere_folge(&basis, &folge).unwrap();

        // Missing audio fails pre-dialog check.
        assert!(pruefe_exportierbares_audio(&basis, &folge.slug).is_err());

        let audio_name = format!("{}.wav", folge.slug);
        let audio_pfad = basis.join(ORDNER).join(&audio_name);
        std::fs::write(&audio_pfad, b"RIFFblocking").unwrap();
        folge.audio_datei = Some(audio_name);
        speichere_folge(&basis, &folge).unwrap();
        assert!(pruefe_exportierbares_audio(&basis, &folge.slug).is_ok());

        // Cancelled save dialog returns Ok(None).
        assert_eq!(
            exportiere_audio_fuer_auswahl(basis.clone(), folge.slug.clone(), None)
                .await
                .unwrap(),
            None
        );

        // Non-.wav choice returns Err.
        let bad = dir.path().join("nicht-wav.mp3");
        assert!(exportiere_audio_fuer_auswahl(
            basis.clone(),
            folge.slug.clone(),
            Some(bad.clone())
        )
        .await
        .is_err());
        assert!(!bad.exists());

        // Valid .wav choice writes asynchronously via spawn_blocking.
        let ok_ziel = dir.path().join("fertig.wav");
        let erg =
            exportiere_audio_fuer_auswahl(basis.clone(), folge.slug.clone(), Some(ok_ziel.clone()))
                .await
                .unwrap()
                .expect("export result");
        assert_eq!(erg.bytes, 12);
        assert_eq!(erg.format, "wav");
        assert_eq!(std::fs::read(&ok_ziel).unwrap(), b"RIFFblocking");

        // Bare filename appends `.wav` when target does not exist yet.
        let bare_neu = dir.path().join("neu-ohne-endung");
        let bare_neu_wav = dir.path().join("neu-ohne-endung.wav");
        let erg_neu =
            exportiere_audio_fuer_auswahl(basis.clone(), folge.slug.clone(), Some(bare_neu))
                .await
                .unwrap()
                .expect("bare filename export");
        assert_eq!(erg_neu.pfad, bare_neu_wav.display().to_string());
        assert_eq!(std::fs::read(&bare_neu_wav).unwrap(), b"RIFFblocking");

        // Bare filename must never silently overwrite an existing `.wav` file because the OS dialog
        // only checked the bare name without `.wav`.
        let bestehend_bare = dir.path().join("bestehend");
        let bestehend_wav = dir.path().join("bestehend.wav");
        std::fs::write(&bestehend_wav, b"ALT-INHALT").unwrap();
        let err =
            exportiere_audio_fuer_auswahl(basis.clone(), folge.slug.clone(), Some(bestehend_bare))
                .await
                .unwrap_err();
        assert!(err.contains(".wav"), "{err}");
        assert_eq!(std::fs::read(&bestehend_wav).unwrap(), b"ALT-INHALT");

        // Explicit `.wav` choice (where the OS dialog already confirmed overwrite) replaces the file.
        let erg_overwrite =
            exportiere_audio_fuer_auswahl(basis, folge.slug, Some(bestehend_wav.clone()))
                .await
                .unwrap()
                .expect("explicit overwrite");
        assert_eq!(erg_overwrite.bytes, 12);
        assert_eq!(std::fs::read(&bestehend_wav).unwrap(), b"RIFFblocking");
    }

    #[test]
    fn ergaenze_wav_endung_only_completes_bare_filenames() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            ergaenze_wav_endung(dir.path().join("meine-folge")),
            dir.path().join("meine-folge.wav")
        );
        assert_eq!(
            ergaenze_wav_endung(dir.path().join("fertig.WAV")),
            dir.path().join("fertig.WAV")
        );
        assert_eq!(
            ergaenze_wav_endung(dir.path().join("falsch.mp3")),
            dir.path().join("falsch.mp3")
        );
        assert_eq!(
            ergaenze_wav_endung(dir.path().join(".wav")),
            dir.path().join(".wav")
        );
        assert_eq!(
            ergaenze_wav_endung(dir.path().to_path_buf()),
            dir.path().to_path_buf()
        );
    }

    #[test]
    fn podcast_state_abbrechen_setzt_flag_und_leert_stand() {
        let state = PodcastState::default();
        state.abbrechen();

        let flag = Arc::new(AtomicBool::new(false));
        *state.abbruch.lock().unwrap() = Some(Arc::clone(&flag));
        *state.stand.lock().unwrap() = Some(PodcastJobStand {
            status: PodcastJobStatus::Laeuft,
            fach: "physik".into(),
            slug: "folge-1".into(),
            titel: "Folge 1".into(),
            kapitel_fertig: 1,
            kapitel_gesamt: 3,
            meldung: "Vertont".into(),
            fehler: None,
            kosten_usd: 0.0,
        });

        state.abbrechen();
        assert!(flag.load(Ordering::Relaxed));
        assert!(state.abbruch.lock().unwrap().is_none());
        assert!(state.stand.lock().unwrap().is_none());
    }
}
