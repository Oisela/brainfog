//! The detached, read-only Glasbox window `glassbox` (0.8.91, GB-03): opened on demand, fed by one
//! `tauri::ipc::Channel` that bundles turns for 33 ms. Without the window there is no subscriber,
//! so the worker only checks an empty slot.

use super::*;
use lern_core::assembler_abgleich::{
    Ablehnungsgrund, CacheDiagnose, GedaechtnisId, KandidatStatus, PraefixAbschnittId,
    SteuerungsAktion, SteuerungsQuelle,
};
use std::sync::atomic::AtomicBool;
use std::sync::mpsc;
use tauri::ipc::Channel;
use tauri::Manager;

pub const LABEL: &str = "glassbox";
/// Carries the redacted excerpt to `main`, which opens the normal feedback dialog with it.
const FEEDBACK_EVENT: &str = "inspektor:glassbox-feedback";
const TAKT: std::time::Duration = std::time::Duration::from_millis(33);
/// A turn with very many candidates must not blow up the feedback file.
const AUSZUG_MAX_BYTES: usize = 16 * 1024;
/// Bounded ring-file capacity for the local JSONL developer mirror (`<cache>/brainfog/glassbox-live.jsonl`).
const SPIEGEL_MAX_ZUEGE: usize = 50;
/// Bounded non-blocking queue for the single background JSONL mirror writer thread.
const SPIEGEL_KANAL_KAPAZITAET: usize = 64;
/// UTF-8 character cap for raw text previews written into the local JSONL mirror (no screenshots).
const SPIEGEL_VORSCHAU_MAX_ZEICHEN: usize = 240;
const SPIEGEL_ORDNER: &str = "brainfog";
const SPIEGEL_DATEI: &str = "glassbox-live.jsonl";

/// Input tokens the provider itself reported as read from its prompt cache.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct CacheMessung {
    pub(super) treffer: u64,
    pub(super) eingabe: u64,
}

#[derive(Debug, Clone, Serialize)]
struct FensterZug {
    #[serde(flatten)]
    zug: GlasboxZug,
    /// `None`: the provider reported nothing, never an estimate.
    cache: Option<CacheMessung>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GlasboxSchub {
    kapazitaet: usize,
    dropped_total: u64,
    zuege: Vec<FensterZug>,
}

pub(super) struct Abo {
    kanal: Channel<GlasboxSchub>,
    wartend: Vec<GlasboxZug>,
    geplant: bool,
}

pub(super) type AboPlatz = Arc<Mutex<Option<Abo>>>;

/// What a flush needs; cheap handles onto the running service.
#[derive(Clone)]
pub(super) struct Quelle {
    pub abo: AboPlatz,
    pub puffer: Arc<Mutex<GlasboxPuffer>>,
    pub dropped_total: Arc<AtomicU64>,
}

impl Quelle {
    /// Starts with everything in the ring buffer. The buffer stays locked until the subscriber is
    /// in place, so no turn can fall between the two. Replaces an older subscriber.
    fn abonnieren(&self, kanal: Channel<GlasboxSchub>) {
        let puffer = self.puffer.lock().unwrap_or_else(|e| e.into_inner());
        let wartend = puffer.eintraege.iter().map(|e| e.zug.clone()).collect();
        *self.abo.lock().unwrap_or_else(|e| e.into_inner()) = Some(Abo {
            kanal,
            wartend,
            geplant: true,
        });
        self.plane();
    }

    fn abmelden(&self) {
        *self.abo.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn spiegel_zeile(&self, zug: &GlasboxZug) -> SpiegelZeile {
        let (antwort, ansicht) = {
            let p = self.puffer.lock().unwrap_or_else(|e| e.into_inner());
            let antwort = zug.ausgabe.as_ref().and_then(|a| p.blob(&a.blob_id));
            let ansicht = p
                .eintraege
                .iter()
                .rev()
                .find(|e| e.zug.seq == zug.seq)
                .and_then(|e| e.assembler_kontext.as_deref())
                .and_then(ansicht_aus_kontext);
            (antwort, ansicht)
        };
        SpiegelZeile::aus_zug(zug, antwort.as_deref(), ansicht)
    }

    /// Called by the worker for every ingested or completed turn.
    pub(super) fn melde(&self, zug: &GlasboxZug) {
        if ist_inspektor_aktiv() {
            globaler_spiegel().spiegeln(self.spiegel_zeile(zug));
        }
        let mut platz = self.abo.lock().unwrap_or_else(|e| e.into_inner());
        let Some(abo) = platz.as_mut() else { return };
        // The assembler report completes a turn that may still be waiting.
        match abo.wartend.iter_mut().find(|z| z.seq == zug.seq) {
            Some(alt) => *alt = zug.clone(),
            None => abo.wartend.push(zug.clone()),
        }
        if !abo.geplant {
            abo.geplant = true;
            self.plane();
        }
    }

    fn plane(&self) {
        let quelle = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(TAKT).await;
            quelle.sende();
        });
    }

    fn sende(&self) {
        let (kanal, wartend) = {
            let mut platz = self.abo.lock().unwrap_or_else(|e| e.into_inner());
            let Some(abo) = platz.as_mut() else { return };
            abo.geplant = false;
            (abo.kanal.clone(), std::mem::take(&mut abo.wartend))
        };
        // Only O(1) `Bytes` handles under the lock; reading the usage out of them happens after.
        let (kapazitaet, antworten): (usize, Vec<_>) = {
            let p = self.puffer.lock().unwrap_or_else(|e| e.into_inner());
            let blob = |z: &GlasboxZug| p.blob(&z.ausgabe.as_ref()?.blob_id);
            (p.kapazitaet, wartend.iter().map(blob).collect())
        };
        let zuege = wartend
            .into_iter()
            .zip(antworten)
            .map(|(zug, antwort)| FensterZug {
                cache: cache_messung(&zug, antwort.as_deref()),
                zug,
            })
            .collect();
        // Fails only when the window is just closing; its Destroyed event then unsubscribes.
        let _ = kanal.send(GlasboxSchub {
            kapazitaet,
            dropped_total: self.dropped_total.load(Ordering::Relaxed),
            zuege,
        });
    }

    fn zug(&self, seq: u64) -> Option<GlasboxZug> {
        let p = self.puffer.lock().unwrap_or_else(|e| e.into_inner());
        let eintrag = p.eintraege.iter().find(|e| e.zug.seq == seq)?;
        Some(eintrag.zug.clone())
    }
}

/// Extracts the view segment from an assembler context key (`<session>:<view>:<purpose>`).
fn ansicht_aus_kontext(kontext: &str) -> Option<String> {
    let mut teile = kontext.rsplitn(3, ':');
    let letzte = teile.next()?;
    let mitte = teile.next();
    let roh = match (mitte, teile.next()) {
        // `<session>:<view>:<purpose>` (even if `<session>` is empty or contains `:`).
        (Some(ansicht), Some(_)) => ansicht,
        // `<session>:<view>` or bare `<view>`.
        _ => letzte,
    };
    let bereinigt = roh.trim();
    (!bereinigt.is_empty()).then(|| bereinigt.to_string())
}

/// Provider-reported token counts extracted from an HTTP JSON or SSE response (never estimated).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct HttpUsage {
    pub(super) eingabe: Option<u64>,
    pub(super) ausgabe: Option<u64>,
    pub(super) cache_treffer: Option<u64>,
    pub(super) thinking: Option<u64>,
}

fn erlaube_aufwand(wert: &str) -> Option<String> {
    let klein = wert.trim().to_ascii_lowercase();
    match klein.as_str() {
        "minimal" | "low" | "medium" | "high" => Some(klein),
        _ => None,
    }
}

/// Extracts the whitelisted reasoning/thinking effort sent in a captured HTTP JSON request body
/// (Gemini `generationConfig.thinkingConfig.thinkingLevel`, OpenAI `reasoning.effort`, Anthropic `output_config.effort`).
pub(super) fn http_aufwand(request_body: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(request_body).ok()?;
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let roh = v["generationConfig"]["thinkingConfig"]["thinkingLevel"]
        .as_str()
        .or_else(|| v["reasoning"]["effort"].as_str())
        .or_else(|| v["reasoning_effort"].as_str())
        .or_else(|| v["output_config"]["effort"].as_str())?;
    erlaube_aufwand(roh)
}

/// Extracts the whitelisted `--effort` flag value from captured CLI subprocess arguments.
pub(super) fn cli_aufwand(flags: &[String]) -> Option<String> {
    let mut iter = flags.iter();
    while let Some(flag) = iter.next() {
        if flag == "--effort" {
            return iter.next().and_then(|v| erlaube_aufwand(v));
        }
        if let Some(wert) = flag.strip_prefix("--effort=") {
            return erlaube_aufwand(wert);
        }
    }
    None
}

fn usage_aus_json(v: &serde_json::Value) -> Option<HttpUsage> {
    let u = [
        &v["usage"],
        &v["message"]["usage"],
        &v["message_delta"]["usage"],
        &v["response"]["usage"],
        &v["usageMetadata"],
    ]
    .into_iter()
    .find(|u| u.is_object())?;

    let eingabe = if let Some(inp) = u["input_tokens"].as_u64() {
        // Anthropic counts cached tokens beside `input_tokens`; OpenAI counts them inside.
        let gelesen = u["cache_read_input_tokens"].as_u64().unwrap_or(0);
        let geschrieben = u["cache_creation_input_tokens"].as_u64().unwrap_or(0);
        Some(inp.saturating_add(gelesen).saturating_add(geschrieben))
    } else {
        u["prompt_tokens"]
            .as_u64()
            .or_else(|| u["promptTokenCount"].as_u64())
    };

    let ausgabe = u["output_tokens"]
        .as_u64()
        .or_else(|| u["completion_tokens"].as_u64())
        .or_else(|| u["candidatesTokenCount"].as_u64());

    let raw_treffer = u["cache_read_input_tokens"]
        .as_u64()
        .or_else(|| u["input_tokens_details"]["cached_tokens"].as_u64())
        .or_else(|| u["prompt_tokens_details"]["cached_tokens"].as_u64())
        .or_else(|| u["cachedContentTokenCount"].as_u64());
    let cache_treffer = raw_treffer.filter(|&t| eingabe.is_some_and(|e| e > 0 && t <= e));

    let thinking = u["thoughtsTokenCount"]
        .as_u64()
        .or_else(|| u["output_tokens_details"]["reasoning_tokens"].as_u64())
        .or_else(|| u["completion_tokens_details"]["reasoning_tokens"].as_u64());

    let usage = HttpUsage {
        eingabe,
        ausgabe,
        cache_treffer,
        thinking,
    };
    (usage != HttpUsage::default()).then_some(usage)
}

/// Extracts real provider-reported usage from a captured HTTP JSON body or SSE `data:` stream.
pub(super) fn http_usage(antwort: &[u8]) -> Option<HttpUsage> {
    let text = std::str::from_utf8(antwort).ok()?;
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(text) {
        return usage_aus_json(&v);
    }
    // From the end: the last report of a stream is the complete one, while Anthropic splits
    // input/cache (`message_start`) and final output (`message_delta`) across two events.
    let mut gesamt = HttpUsage::default();
    for zeile in text
        .lines()
        .rev()
        .filter_map(|z| z.strip_prefix("data:"))
        .filter(|z| z.contains("\"usage"))
    {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(zeile) else {
            continue;
        };
        let Some(teil) = usage_aus_json(&v) else {
            continue;
        };
        gesamt.eingabe = gesamt.eingabe.or(teil.eingabe);
        gesamt.ausgabe = gesamt.ausgabe.or(teil.ausgabe);
        gesamt.cache_treffer = gesamt.cache_treffer.or(teil.cache_treffer);
        gesamt.thinking = gesamt.thinking.or(teil.thinking);
        if gesamt.eingabe.is_some()
            && gesamt.ausgabe.is_some()
            && gesamt.cache_treffer.is_some()
            && gesamt.thinking.is_some()
        {
            break;
        }
    }
    (gesamt != HttpUsage::default()).then_some(gesamt)
}

fn cache_messung_aus(zug: &GlasboxZug, http: Option<HttpUsage>) -> Option<CacheMessung> {
    let messung = |treffer: u64, eingabe: u64| {
        (eingabe > 0 && treffer <= eingabe).then_some(CacheMessung { treffer, eingabe })
    };
    if zug.wahrheits_grenze == WahrheitsGrenze::CliSubprocessStdio {
        let u = zug.cli_usage.as_ref()?;
        return messung(u.cache_treffer?, u.tokens_ein);
    }
    let u = http?;
    messung(u.cache_treffer?, u.eingabe?)
}

/// Reads the cache usage the provider reported: from the CLI `usage`, or from the captured HTTP
/// answer (one JSON object or SSE `data:` lines of Anthropic, OpenAI Responses and Gemini).
pub(super) fn cache_messung(zug: &GlasboxZug, antwort: Option<&[u8]>) -> Option<CacheMessung> {
    let http = if zug.wahrheits_grenze == WahrheitsGrenze::CliSubprocessStdio {
        None
    } else {
        antwort.and_then(http_usage)
    };
    cache_messung_aus(zug, http)
}

/// The part of a turn that belongs to one step of the window; `None` for an unknown step.
fn schritt_auszug(zug: &GlasboxZug, schritt: &str) -> Option<serde_json::Value> {
    use serde_json::json;
    let asm = zug.assembler.as_ref();
    Some(match schritt {
        "zug" => json!({}),
        "eingabe" => json!(zug.eingabe),
        "ausgabe" => json!(zug.ausgabe),
        "cli_flags" => json!(zug.cli_flags),
        "praefix" => json!(asm.map(|a| &a.praefix_balken)),
        "steuerung" => json!(asm.map(|a| &a.verdicts)),
        "cache" => json!({
            "vergleich": asm.and_then(|a| a.cache_diff.as_ref()),
            "cli_usage": zug.cli_usage,
        }),
        g => {
            let id = GedaechtnisId::ALLE.into_iter().find(|id| id.id() == g)?;
            json!(asm.and_then(|a| a.gedaechtnisse.iter().find(|b| b.id == id)))
        }
    })
}

/// Markdown section for the feedback file. The finished text goes through `redaktiere_mit_vault`
/// as a whole, so nothing reaches the dialog that was not redacted here.
fn feedback_auszug(
    zug: &GlasboxZug,
    schritt: &str,
    dropped_total: u64,
    vault_root: Option<&Path>,
) -> Option<String> {
    let inhalt = serde_json::json!({
        "schritt": schritt,
        "auszug": schritt_auszug(zug, schritt)?,
        "zug": {
            "seq": zug.seq,
            "zeit": zug.zeit,
            "wahrheits_grenze": zug.wahrheits_grenze,
            "anbieter": zug.anbieter,
            "modell": zug.modell,
            "dauer_ms": zug.dauer_ms,
            "erstes_wort_ms": zug.erstes_wort_ms,
            "status": zug.status,
            "http_status": zug.http_status,
            "exit_code": zug.exit_code,
            "fehlercode": zug.fehlercode,
            "ausgabe_gekappt": zug.ausgabe_gekappt,
            "eingabe_sha256": zug.eingabe.as_ref().map(|p| &p.sha256_hex),
            "ausgabe_sha256": zug.ausgabe.as_ref().map(|p| &p.sha256_hex),
            "dropped_total": dropped_total,
        },
    });
    let json = serde_json::to_string_pretty(&inhalt).ok()?;
    let redaktiert = redaktiere_text(&json, vault_root);
    let kurz = kuerze_utf8_bytes(&redaktiert, AUSZUG_MAX_BYTES);
    let rest = if kurz.len() < redaktiert.len() {
        "\n… (gekürzt)"
    } else {
        ""
    };
    Some(format!(
        "## Glasbox-Ausschnitt (automatisch bereinigt)\n\n```json\n{kurz}{rest}\n```\n"
    ))
}

/// Opens the window or brings the open one to the front; there is never a second one.
fn oeffnen<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<()> {
    if let Some(fenster) = app.get_window(LABEL) {
        nach_vorn(&fenster);
        return Ok(());
    }
    let titel = crate::ipc_fehler(
        crate::sprache_von(app),
        "Brainfog — Glasbox",
        "Brainfog — Glass Box",
    );
    let url = tauri::WebviewUrl::App("index.html#glassbox".into());
    tauri::WebviewWindowBuilder::new(app, LABEL, url)
        .title(titel)
        .inner_size(1120.0, 760.0)
        .min_inner_size(480.0, 420.0)
        .build()?;
    Ok(())
}

fn nach_vorn<R: tauri::Runtime>(fenster: &tauri::Window<R>) {
    let _ = fenster.show();
    let _ = fenster.unminimize();
    let _ = fenster.set_focus();
}

/// Closing the window ends the subscription. It never outlives the main window, or the app would
/// keep running without one.
pub fn fenster_zerstoert<R: tauri::Runtime>(app: &tauri::AppHandle<R>, label: &str) {
    match label {
        LABEL => {
            setze_inspektor_aktiv(false);
            glasbox_dienst().quelle().abmelden();
        }
        "main" => {
            if let Some(fenster) = app.get_webview_window(LABEL) {
                let _ = fenster.destroy();
            }
        }
        _ => {}
    }
}

// async: building a window inside a synchronous command deadlocks on Windows.
#[tauri::command]
pub async fn inspektor_glassbox_oeffnen(app: tauri::AppHandle) -> Result<(), String> {
    oeffnen(&app).map_err(|e| {
        crate::ipc_fehler(
            crate::sprache_von(&app),
            format!("Die Glasbox ließ sich nicht öffnen: {e}"),
            format!("The glass box could not be opened: {e}"),
        )
    })?;
    setze_inspektor_aktiv(true);
    Ok(())
}

/// Streams the buffered and all following turns to the window until it closes.
#[tauri::command]
pub fn inspektor_glassbox_abonnieren(kanal: Channel<GlasboxSchub>) {
    glasbox_dienst().quelle().abonnieren(kanal);
}

/// Hands a redacted excerpt of one step to the main window, which opens the feedback dialog.
/// Nothing is stored here: he still writes and sends it himself.
#[tauri::command]
pub async fn inspektor_glassbox_feedback(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    seq: u64,
    schritt: String,
) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    let vault = aktueller_vault(&state).map_err(|_| crate::no_vault(sprache))?;
    let dienst = glasbox_dienst();
    let auszug = dienst.quelle().zug(seq).and_then(|zug| {
        let verloren = dienst.kanal.dropped_total();
        feedback_auszug(&zug, &schritt, verloren, Some(vault.root()))
    });
    let (Some(auszug), Some(haupt)) = (auszug, app.get_window("main")) else {
        return Err(crate::ipc_fehler(
            sprache,
            "Dieser Zug ist nicht mehr im Puffer.",
            "This turn is no longer in the buffer.",
        ));
    };
    app.emit_to("main", FEEDBACK_EVENT, auszug)
        .map_err(|e| e.to_string())?;
    nach_vorn(&haupt);
    Ok(())
}

// ---------------------------------------------------------------------------
// Local JSONL developer mirror (`<cache>/brainfog/glassbox-live.jsonl`, max 50 turns).
// Strictly inactive (zero file I/O, zero thread spawn) unless the developer inspector is enabled.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
struct SpiegelPraefixToken {
    id: PraefixAbschnittId,
    tokens: u64,
    bytes: usize,
    cache_stabil: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
struct SpiegelTokens {
    eingabe: Option<u64>,
    ausgabe: Option<u64>,
    cache_treffer: Option<u64>,
    thinking: Option<u64>,
    praefix: Vec<SpiegelPraefixToken>,
}

#[derive(Debug, Clone, Serialize)]
struct SpiegelVerworfen {
    titel: String,
    tokens: u64,
    grund: Option<Ablehnungsgrund>,
}

#[derive(Debug, Clone, Serialize)]
struct SpiegelGedaechtnis {
    id: GedaechtnisId,
    name: String,
    geladen: u32,
    gekuerzt: u32,
    verworfen: u32,
    tokens_geladen: u64,
    tokens_verworfen: u64,
    verworfene: Vec<SpiegelVerworfen>,
}

#[derive(Debug, Clone, Serialize)]
struct SpiegelVerdict {
    quelle: SteuerungsQuelle,
    aktion: SteuerungsAktion,
    regel: String,
    begruendung: String,
}

#[derive(Debug, Clone, Serialize)]
struct SpiegelVorschau {
    raw_bytes: usize,
    sha256_hex: String,
    gekuerzt: bool,
    text: String,
}

#[derive(Debug, Clone, Serialize)]
struct SpiegelZeile {
    seq: u64,
    zeit: String,
    aktive_ansicht: Option<String>,
    wahrheits_grenze: WahrheitsGrenze,
    anbieter: String,
    modell: String,
    status: TraceStatus,
    dauer_ms: u64,
    erstes_wort_ms: Option<u64>,
    http_status: Option<u16>,
    exit_code: Option<i32>,
    fehlercode: Option<String>,
    cache: Option<CacheMessung>,
    cache_diagnose: Option<CacheDiagnose>,
    tokens: SpiegelTokens,
    gedaechtnis: Vec<SpiegelGedaechtnis>,
    verdicts: Vec<SpiegelVerdict>,
    eingabe_vorschau: Option<SpiegelVorschau>,
    ausgabe_vorschau: Option<SpiegelVorschau>,
}

fn kuerze_zeichen(text: &str, max_zeichen: usize) -> (String, bool) {
    let mut it = text.chars();
    let kurz: String = it.by_ref().take(max_zeichen).collect();
    if it.next().is_some() {
        (format!("{kurz}…"), true)
    } else {
        (kurz, false)
    }
}

fn spiegel_vorschau(v: &PayloadVorschau) -> SpiegelVorschau {
    let (text, mehr) = kuerze_zeichen(&v.vorschau_utf8, SPIEGEL_VORSCHAU_MAX_ZEICHEN);
    SpiegelVorschau {
        raw_bytes: v.raw_bytes,
        sha256_hex: v.sha256_hex.clone(),
        gekuerzt: v.gekuerzt || mehr,
        text,
    }
}

impl SpiegelZeile {
    fn aus_zug(zug: &GlasboxZug, antwort: Option<&[u8]>, aktive_ansicht: Option<String>) -> Self {
        let http = if zug.wahrheits_grenze == WahrheitsGrenze::CliSubprocessStdio {
            None
        } else {
            antwort.and_then(http_usage)
        };
        let cache = cache_messung_aus(zug, http);
        let asm = zug.assembler.as_ref();
        let praefix = asm
            .map(|a| {
                a.praefix_balken
                    .iter()
                    .map(|p| SpiegelPraefixToken {
                        id: p.id,
                        tokens: p.tokens,
                        bytes: p.bytes,
                        cache_stabil: p.cache_stabil,
                    })
                    .collect()
            })
            .unwrap_or_default();
        let tokens = SpiegelTokens {
            eingabe: zug
                .cli_usage
                .as_ref()
                .map(|u| u.tokens_ein)
                .or_else(|| http.and_then(|u| u.eingabe))
                .or_else(|| cache.map(|c| c.eingabe)),
            ausgabe: zug
                .cli_usage
                .as_ref()
                .map(|u| u.tokens_aus)
                .or_else(|| http.and_then(|u| u.ausgabe)),
            cache_treffer: cache
                .map(|c| c.treffer)
                .or_else(|| zug.cli_usage.as_ref().and_then(|u| u.cache_treffer))
                .or_else(|| http.and_then(|u| u.cache_treffer)),
            thinking: zug
                .cli_usage
                .as_ref()
                .and_then(|u| u.thinking_tokens)
                .or_else(|| http.and_then(|u| u.thinking)),
            praefix,
        };
        let gedaechtnis = asm
            .map(|a| {
                a.gedaechtnisse
                    .iter()
                    .map(|g| SpiegelGedaechtnis {
                        id: g.id,
                        name: g.name.clone(),
                        geladen: g.geladen,
                        gekuerzt: g.gekuerzt,
                        verworfen: g.verworfen,
                        tokens_geladen: g.tokens_geladen,
                        tokens_verworfen: g.tokens_verworfen,
                        verworfene: g
                            .kandidaten
                            .iter()
                            .filter(|k| k.status == KandidatStatus::Verworfen)
                            .map(|k| SpiegelVerworfen {
                                titel: k.titel.clone(),
                                tokens: k.tokens,
                                grund: k.grund,
                            })
                            .collect(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        let verdicts = asm
            .map(|a| {
                a.verdicts
                    .iter()
                    .map(|v| SpiegelVerdict {
                        quelle: v.quelle,
                        aktion: v.aktion,
                        regel: v.regel.clone(),
                        begruendung: kuerze_zeichen(&v.begruendung, SPIEGEL_VORSCHAU_MAX_ZEICHEN).0,
                    })
                    .collect()
            })
            .unwrap_or_default();
        Self {
            seq: zug.seq,
            zeit: zug.zeit.clone(),
            aktive_ansicht,
            wahrheits_grenze: zug.wahrheits_grenze,
            anbieter: zug.anbieter.clone(),
            modell: zug.modell.clone(),
            status: zug.status,
            dauer_ms: zug.dauer_ms,
            erstes_wort_ms: zug.erstes_wort_ms,
            http_status: zug.http_status,
            exit_code: zug.exit_code,
            fehlercode: zug.fehlercode.clone(),
            cache,
            cache_diagnose: asm.and_then(|a| a.cache_diff.as_ref().map(|d| d.diagnose)),
            tokens,
            gedaechtnis,
            verdicts,
            eingabe_vorschau: zug.eingabe.as_ref().map(spiegel_vorschau),
            ausgabe_vorschau: zug.ausgabe.as_ref().map(spiegel_vorschau),
        }
    }
}

/// Resolves the platform cache directory without extra crate dependencies, matching `dirs::cache_dir`.
fn standard_cache_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(|h| PathBuf::from(h).join("Library").join("Caches"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CACHE_HOME").filter(|v| !v.is_empty()) {
            let p = PathBuf::from(xdg);
            if p.is_absolute() {
                return Some(p);
            }
        }
        std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(|h| PathBuf::from(h).join(".cache"))
    }
    #[cfg(not(any(unix, target_os = "windows")))]
    {
        None
    }
}

fn standard_spiegel_pfad() -> Option<PathBuf> {
    standard_cache_dir().map(|c| c.join(SPIEGEL_ORDNER).join(SPIEGEL_DATEI))
}

enum SpiegelNachricht {
    Eintrag {
        seq: u64,
        zeile: String,
    },
    #[cfg(test)]
    Flush(mpsc::SyncSender<()>),
}

struct SpiegelDatei {
    pfad: PathBuf,
    eintraege: VecDeque<(Option<u64>, String)>,
    geladen: bool,
}

impl SpiegelDatei {
    fn neu(pfad: PathBuf) -> Self {
        Self {
            pfad,
            eintraege: VecDeque::with_capacity(SPIEGEL_MAX_ZUEGE),
            geladen: false,
        }
    }

    fn lade_bestand(&mut self) {
        if self.geladen {
            return;
        }
        self.geladen = true;
        let Ok(inhalt) = fs::read_to_string(&self.pfad) else {
            return;
        };
        for zeile in inhalt.lines().filter(|z| !z.trim().is_empty()) {
            if serde_json::from_str::<serde_json::Value>(zeile).is_err() {
                continue;
            }
            // Previous-session entries carry `None` so a restart at `seq = 1` appends instead of overwriting.
            self.eintraege.push_back((None, zeile.to_string()));
        }
        while self.eintraege.len() > SPIEGEL_MAX_ZUEGE {
            self.eintraege.pop_front();
        }
    }

    fn schreibe(&mut self, seq: u64, zeile: String) {
        self.lade_bestand();
        if let Some(alt) = self
            .eintraege
            .iter_mut()
            .rev()
            .find(|(s, _)| *s == Some(seq))
        {
            alt.1 = zeile;
        } else {
            // Keep previous-session (`None`) lines untouched in front; sort current-session `Some(seq)` ascending.
            let pos = self
                .eintraege
                .iter()
                .position(|(s, _)| s.is_some_and(|s| s > seq))
                .unwrap_or(self.eintraege.len());
            self.eintraege.insert(pos, (Some(seq), zeile));
            while self.eintraege.len() > SPIEGEL_MAX_ZUEGE {
                self.eintraege.pop_front();
            }
        }
        let mut puffer = String::new();
        for (_, z) in &self.eintraege {
            puffer.push_str(z);
            puffer.push('\n');
        }
        let _ = lern_core::atomic::write_atomic(&self.pfad, puffer.as_bytes());
    }
}

struct CacheSpiegel {
    aktiv: AtomicBool,
    pfad: Option<PathBuf>,
    sender: Mutex<Option<mpsc::SyncSender<SpiegelNachricht>>>,
}

impl CacheSpiegel {
    fn neu(pfad: Option<PathBuf>, aktiv: bool) -> Self {
        Self {
            aktiv: AtomicBool::new(aktiv),
            pfad,
            sender: Mutex::new(None),
        }
    }

    fn setze_aktiv(&self, aktiv: bool) {
        self.aktiv.store(aktiv, Ordering::Relaxed);
    }

    fn ist_aktiv(&self) -> bool {
        self.aktiv.load(Ordering::Relaxed)
    }

    fn hole_oder_starte_sender(&self) -> Option<mpsc::SyncSender<SpiegelNachricht>> {
        let mut guard = self.sender.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(tx) = guard.as_ref() {
            return Some(tx.clone());
        }
        let pfad = self.pfad.clone()?;
        let (tx, rx) = mpsc::sync_channel::<SpiegelNachricht>(SPIEGEL_KANAL_KAPAZITAET);
        let gestartet = std::thread::Builder::new()
            .name("inspektor-glasbox-spiegel".into())
            .spawn(move || {
                let mut datei = SpiegelDatei::neu(pfad);
                while let Ok(nachricht) = rx.recv() {
                    match nachricht {
                        SpiegelNachricht::Eintrag { seq, zeile } => datei.schreibe(seq, zeile),
                        #[cfg(test)]
                        SpiegelNachricht::Flush(ack) => {
                            let _ = ack.send(());
                        }
                    }
                }
            });
        if gestartet.is_err() {
            return None;
        }
        *guard = Some(tx.clone());
        Some(tx)
    }

    /// Strictly non-blocking: drops on backpressure or I/O errors, never spawns when inactive.
    fn spiegeln(&self, zeile: SpiegelZeile) {
        if !self.ist_aktiv() {
            return;
        }
        let Ok(json) = serde_json::to_string(&zeile) else {
            return;
        };
        let Some(tx) = self.hole_oder_starte_sender() else {
            return;
        };
        let _ = tx.try_send(SpiegelNachricht::Eintrag {
            seq: zeile.seq,
            zeile: json,
        });
    }

    #[cfg(test)]
    fn warte_leer(&self) {
        let tx = {
            let guard = self.sender.lock().unwrap_or_else(|e| e.into_inner());
            guard.clone()
        };
        if let Some(tx) = tx {
            let (ack_tx, ack_rx) = mpsc::sync_channel(1);
            let _ = tx.send(SpiegelNachricht::Flush(ack_tx));
            let _ = ack_rx.recv_timeout(std::time::Duration::from_secs(5));
        }
    }
}

static GLOBALER_SPIEGEL: OnceLock<CacheSpiegel> = OnceLock::new();

fn globaler_spiegel() -> &'static CacheSpiegel {
    GLOBALER_SPIEGEL.get_or_init(|| CacheSpiegel::neu(standard_spiegel_pfad(), false))
}

/// Enables or disables the local JSONL mirror (strictly off by default).
pub fn setze_inspektor_aktiv(aktiv: bool) {
    globaler_spiegel().setze_aktiv(aktiv);
}

/// Returns whether the developer inspector mirror is currently active.
pub fn ist_inspektor_aktiv() -> bool {
    globaler_spiegel().ist_aktiv()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use tauri::ipc::InvokeResponseBody;

    const FRIST: Duration = Duration::from_secs(20);

    fn http(antwort: &str) -> GlasboxRohZug {
        GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
            wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
            anbieter: "anthropic",
            modell: "test-modell".into(),
            endpunkt: "https://example.invalid/v1/messages".into(),
            request_body: Bytes::from_static(br#"{"system":"Beispiel"}"#),
            response_status: Some(200),
            response_body: Some(Bytes::copy_from_slice(antwort.as_bytes())),
            response_gekappt: false,
            dauer_ms: 12,
            erstes_wort_ms: None,
            fehler: None,
            lauf_id: None,
        })
    }

    fn kanal() -> (Channel<GlasboxSchub>, mpsc::Receiver<serde_json::Value>) {
        let (tx, rx) = mpsc::channel();
        let kanal = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("expected JSON");
            };
            let _ = tx.send(serde_json::from_str(&json).unwrap());
            Ok(())
        });
        (kanal, rx)
    }

    fn seqs(schub: &serde_json::Value) -> Vec<u64> {
        let zuege = schub["zuege"].as_array().unwrap();
        zuege.iter().map(|z| z["seq"].as_u64().unwrap()).collect()
    }

    #[test]
    fn abo_liefert_bestand_dann_gebuendelt_neues_und_endet_mit_dem_fenster() {
        let dienst = GlasboxDienst::<tauri::test::MockRuntime>::starten(64);
        let quelle = dienst.quelle();
        assert!(dienst.kanal.try_send(http("{}")));
        while quelle.zug(1).is_none() {
            std::thread::yield_now();
        }
        // Nobody subscribed: nothing is collected for a window.
        assert!(quelle.abo.lock().unwrap().is_none());

        let (k, rx) = kanal();
        quelle.abonnieren(k);
        let erster = rx.recv_timeout(FRIST).unwrap();
        assert_eq!(seqs(&erster), [1]);
        assert_eq!(erster["kapazitaet"], MAX_GLASBOX_ZUEGE);

        for _ in 0..10 {
            assert!(dienst.kanal.try_send(http("{}")));
        }
        let (mut da, mut schuebe) = (Vec::new(), 0);
        while da.len() < 10 {
            da.extend(seqs(&rx.recv_timeout(FRIST).unwrap()));
            schuebe += 1;
        }
        assert_eq!(da, (2..=11).collect::<Vec<_>>());
        assert!(schuebe < 10, "every turn came alone: {schuebe}");

        quelle.abmelden();
        // The channel is dropped with the subscriber, so nothing can arrive any more.
        assert!(rx.recv_timeout(FRIST).is_err());
        assert!(quelle.abo.lock().unwrap().is_none());
    }

    #[test]
    fn spaeter_ergaenzter_zug_ersetzt_den_wartenden() {
        let dienst = GlasboxDienst::<tauri::test::MockRuntime>::starten(64);
        let quelle = dienst.quelle();
        let (k, _rx) = kanal();
        *quelle.abo.lock().unwrap() = Some(Abo {
            kanal: k,
            wartend: Vec::new(),
            geplant: true,
        });
        let mut zug = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        quelle.melde(&zug);
        zug.assembler = Some(ZugAssemblerBericht::default());
        quelle.melde(&zug);
        let platz = quelle.abo.lock().unwrap();
        assert_eq!(platz.as_ref().unwrap().wartend, [zug]);
    }

    #[test]
    fn cache_treffer_nur_wenn_der_anbieter_ihn_meldet() {
        let miss = |antwort: &str| {
            let zug = GlasboxPuffer::default().aufnehmen(http(antwort), None);
            cache_messung(&zug, Some(antwort.as_bytes())).map(|c| (c.treffer, c.eingabe))
        };
        let anthropic = concat!(
            "event: message_start\n",
            r#"data: {"type":"message_start","message":{"usage":{"input_tokens":10,"cache_read_input_tokens":80,"cache_creation_input_tokens":10}}}"#,
            "\n\n",
            r#"data: {"type":"message_delta","usage":{"output_tokens":5}}"#,
            "\n\n",
        );
        assert_eq!(miss(anthropic), Some((80, 100)));
        let openai = r#"data: {"type":"response.completed","response":{"usage":{"input_tokens":50,"input_tokens_details":{"cached_tokens":0}}}}"#;
        assert_eq!(miss(openai), Some((0, 50)));
        let gemini = r#"{"usageMetadata":{"promptTokenCount":40,"cachedContentTokenCount":30}}"#;
        assert_eq!(miss(gemini), Some((30, 40)));
        // Not reported, broken or impossible: not measured.
        assert_eq!(miss(r#"{"usageMetadata":{"promptTokenCount":40}}"#), None);
        assert_eq!(miss("kaputt"), None);
        assert_eq!(
            miss(r#"{"usage":{"input_tokens":1,"input_tokens_details":{"cached_tokens":2}}}"#),
            None
        );
    }

    #[test]
    fn feedback_auszug_ist_immer_redigiert() {
        let root = Path::new("/home/erfunden/Mein Vault");
        let geheim = format!(
            "Schau in {}/notizen/a.md, key sk-ant-test-abcdefghijklmnop, mail wer@example.org",
            root.display()
        );
        // As if ingest had not redacted: the excerpt must not rely on it.
        let mut zug = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        zug.modell = geheim.clone();
        zug.eingabe.as_mut().unwrap().vorschau_utf8 = geheim.clone();
        zug.assembler = Some(ZugAssemblerBericht {
            gedaechtnisse: buchhaltung_aus_kandidaten(vec![KandidatEintrag {
                gedaechtnis: GedaechtnisId::G4,
                quelle: geheim.clone(),
                titel: "Schwingung".into(),
                status: KandidatStatus::Verworfen,
                tokens: 7,
                grund: Some(Ablehnungsgrund::Budget),
                detail: Some(geheim),
            }]),
            ..Default::default()
        });
        for schritt in [
            "zug",
            "eingabe",
            "ausgabe",
            "cli_flags",
            "praefix",
            "steuerung",
            "cache",
            "G4",
        ] {
            let text = feedback_auszug(&zug, schritt, 0, Some(root)).unwrap();
            for verboten in [
                "erfunden",
                "Mein Vault",
                "sk-ant-test-abc",
                "wer@example.org",
            ] {
                assert!(!text.contains(verboten), "{schritt}: {verboten}\n{text}");
            }
        }
        let g4 = feedback_auszug(&zug, "G4", 3, Some(root)).unwrap();
        assert!(g4.contains("Schwingung") && g4.contains("\"dropped_total\": 3"));
        assert!(feedback_auszug(&zug, "vault", 0, Some(root)).is_none());
    }

    #[test]
    fn feedback_auszug_bleibt_klein() {
        let mut zug = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        zug.eingabe.as_mut().unwrap().vorschau_utf8 = "ä".repeat(AUSZUG_MAX_BYTES);
        let text = feedback_auszug(&zug, "eingabe", 0, None).unwrap();
        assert!(text.len() < AUSZUG_MAX_BYTES + 200);
        assert!(text.contains("(gekürzt)") && text.ends_with("```\n"));
    }

    #[test]
    fn zweites_oeffnen_legt_kein_zweites_fenster_an() {
        let app = tauri::test::mock_app();
        oeffnen(app.handle()).unwrap();
        oeffnen(app.handle()).unwrap();
        assert_eq!(app.webview_windows().len(), 1);
        assert!(app.get_webview_window(LABEL).is_some());
    }

    #[test]
    fn capability_gibt_dem_fenster_kein_einziges_plugin_recht() {
        let eigene: serde_json::Value =
            serde_json::from_str(include_str!("../../capabilities/glassbox.json")).unwrap();
        assert_eq!(eigene["windows"], serde_json::json!([LABEL]));
        assert_eq!(eigene["permissions"], serde_json::json!([]));
        for andere in [
            include_str!("../../capabilities/default.json"),
            include_str!("../../capabilities/liveblick.json"),
        ] {
            let c: serde_json::Value = serde_json::from_str(andere).unwrap();
            let ziele: Vec<_> = ["windows", "webviews"]
                .iter()
                .filter_map(|feld| c[feld].as_array())
                .flatten()
                .collect();
            assert!(!ziele.is_empty());
            assert!(ziele.iter().all(|f| *f != LABEL && *f != "*"));
        }
    }

    #[test]
    fn spiegel_ringpuffer_kappt_auf_50_zuege_und_aktualisiert_gleiche_seq() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("brainfog").join(SPIEGEL_DATEI);
        let spiegel = CacheSpiegel::neu(Some(pfad.clone()), true);
        let mut puffer = GlasboxPuffer::default();

        for _ in 1..=55 {
            let zug = puffer.aufnehmen(http("{}"), None);
            spiegel.spiegeln(SpiegelZeile::aus_zug(&zug, None, Some("tutor".into())));
        }
        // Enriching turn 55 with an assembler report updates its line in place rather than adding a 51st line.
        let mut letzter = puffer.snapshot(0, Some(1)).zuege.pop().unwrap();
        assert_eq!(letzter.seq, 55);
        letzter.assembler = Some(ZugAssemblerBericht {
            verdicts: vec![SteuerungsVerdict {
                quelle: SteuerungsQuelle::Router,
                aktion: SteuerungsAktion::Allow,
                regel: "regel-1".into(),
                begruendung: "ok".into(),
                ziel: None,
                vorher: None,
                nachher: None,
            }],
            ..Default::default()
        });
        spiegel.spiegeln(SpiegelZeile::aus_zug(&letzter, None, Some("tutor".into())));
        spiegel.warte_leer();

        let inhalt = fs::read_to_string(&pfad).unwrap();
        let zeilen: Vec<serde_json::Value> = inhalt
            .lines()
            .map(|z| serde_json::from_str(z).unwrap())
            .collect();
        assert_eq!(zeilen.len(), SPIEGEL_MAX_ZUEGE);
        let seqs: Vec<u64> = zeilen.iter().map(|z| z["seq"].as_u64().unwrap()).collect();
        assert_eq!(seqs, (6..=55).collect::<Vec<_>>());
        assert_eq!(zeilen.last().unwrap()["verdicts"][0]["regel"], "regel-1");
    }

    #[test]
    fn spiegel_inaktiv_legt_weder_ordner_noch_datei_an() {
        let dir = tempfile::tempdir().unwrap();
        let unterordner = dir.path().join("nicht-anlegen");
        let pfad = unterordner.join(SPIEGEL_DATEI);
        let spiegel = CacheSpiegel::neu(Some(pfad.clone()), false);

        let zug = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        spiegel.spiegeln(SpiegelZeile::aus_zug(&zug, None, Some("heute".into())));
        spiegel.warte_leer();

        assert!(!unterordner.exists());
        assert!(!pfad.exists());
        assert!(spiegel.sender.lock().unwrap().is_none());
    }

    #[test]
    fn spiegel_kuerzt_utf8_sicher_und_fuellt_pflichtfelder() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("brainfog").join(SPIEGEL_DATEI);
        let spiegel = CacheSpiegel::neu(Some(pfad.clone()), true);

        let antwort = r#"{"usage":{"input_tokens":20,"cache_read_input_tokens":80,"cache_creation_input_tokens":0}}"#;
        let mut zug = GlasboxPuffer::default().aufnehmen(http(antwort), None);
        zug.eingabe.as_mut().unwrap().vorschau_utf8 = "äöüßω²🧪".repeat(60);
        zug.assembler = Some(ZugAssemblerBericht {
            gedaechtnisse: buchhaltung_aus_kandidaten(vec![
                KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G4,
                    quelle: "cortexe/physik.md".into(),
                    titel: "Schwingung".into(),
                    status: KandidatStatus::Geladen,
                    tokens: 42,
                    grund: None,
                    detail: None,
                },
                KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G4,
                    quelle: "cortexe/alt.md".into(),
                    titel: "Verworfener Skill".into(),
                    status: KandidatStatus::Verworfen,
                    tokens: 18,
                    grund: Some(Ablehnungsgrund::Budget),
                    detail: None,
                },
            ]),
            praefix_balken: baue_praefix_balken(b"", b"Systemtext", b"", b"", b"Frage"),
            verdicts: vec![SteuerungsVerdict {
                quelle: SteuerungsQuelle::NoSpoilerGuardrail,
                aktion: SteuerungsAktion::Rewrite,
                regel: "kein-spoiler".into(),
                begruendung: "Hinweis statt Lösung".into(),
                ziel: None,
                vorher: None,
                nachher: None,
            }],
            cache_diff: Some(lern_core::assembler_abgleich::PromptCacheDiff {
                vorher_seq: 0,
                diagnose: CacheDiagnose::Gruen,
                erster_bruch: None,
                abstand_ms: 1000,
                ttl_ms: PROMPT_CACHE_TTL_MS,
                modell_gleich: true,
                diagnose_grund: "ok".into(),
                bloecke: Vec::new(),
            }),
            ..Default::default()
        });
        spiegel.spiegeln(SpiegelZeile::aus_zug(
            &zug,
            Some(antwort.as_bytes()),
            Some("tutor".into()),
        ));
        spiegel.warte_leer();

        let inhalt = fs::read_to_string(&pfad).unwrap();
        let zeilen: Vec<&str> = inhalt.lines().collect();
        assert_eq!(zeilen.len(), 1);
        let obj: serde_json::Value = serde_json::from_str(zeilen[0]).unwrap();

        assert_eq!(obj["seq"], 1);
        assert!(obj["zeit"].as_str().is_some_and(|s| !s.is_empty()));
        assert_eq!(obj["aktive_ansicht"], "tutor");
        assert_eq!(obj["dauer_ms"], 12);
        assert_eq!(obj["cache"]["treffer"], 80);
        assert_eq!(obj["cache"]["eingabe"], 100);
        assert_eq!(obj["cache_diagnose"], "gruen");
        assert_eq!(obj["tokens"]["eingabe"], 100);
        assert_eq!(obj["tokens"]["cache_treffer"], 80);
        assert!(!obj["tokens"]["praefix"].as_array().unwrap().is_empty());
        assert_eq!(obj["verdicts"][0]["aktion"], "REWRITE");

        let g4 = obj["gedaechtnis"]
            .as_array()
            .unwrap()
            .iter()
            .find(|g| g["id"] == "G4")
            .unwrap();
        assert_eq!(g4["geladen"], 1);
        assert_eq!(g4["verworfen"], 1);
        assert_eq!(g4["verworfene"][0]["titel"], "Verworfener Skill");
        assert_eq!(g4["verworfene"][0]["grund"], "budget");

        let text = obj["eingabe_vorschau"]["text"].as_str().unwrap();
        assert_eq!(obj["eingabe_vorschau"]["gekuerzt"], true);
        assert!(text.ends_with('…'));
        assert_eq!(text.chars().count(), SPIEGEL_VORSCHAU_MAX_ZEICHEN + 1);
    }

    #[test]
    fn spiegel_ignoriert_schreibfehler_leise() {
        let dir = tempfile::tempdir().unwrap();
        // Pointing at an existing directory makes rename/write fail; must never panic or block.
        let spiegel = CacheSpiegel::neu(Some(dir.path().to_path_buf()), true);
        let zug = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        spiegel.spiegeln(SpiegelZeile::aus_zug(&zug, None, None));
        spiegel.warte_leer();
        assert!(dir.path().is_dir());
    }

    #[test]
    fn spiegel_neustart_haengt_neue_seq_1_hinten_an() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("brainfog").join(SPIEGEL_DATEI);

        // First session writes seq 1 and seq 2.
        let s1 = CacheSpiegel::neu(Some(pfad.clone()), true);
        let mut p1 = GlasboxPuffer::default();
        for ansicht in ["sitzung-1-a", "sitzung-1-b"] {
            let zug = p1.aufnehmen(http("{}"), None);
            s1.spiegeln(SpiegelZeile::aus_zug(&zug, None, Some(ansicht.into())));
        }
        s1.warte_leer();

        // Simulated restart: fresh buffer starts at seq 1 again; must append, not overwrite line 0.
        let s2 = CacheSpiegel::neu(Some(pfad.clone()), true);
        let zug_neu = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        assert_eq!(zug_neu.seq, 1);
        s2.spiegeln(SpiegelZeile::aus_zug(
            &zug_neu,
            None,
            Some("sitzung-2-a".into()),
        ));
        s2.warte_leer();

        let inhalt = fs::read_to_string(&pfad).unwrap();
        let ansichten: Vec<String> = inhalt
            .lines()
            .map(|z| {
                let v: serde_json::Value = serde_json::from_str(z).unwrap();
                v["aktive_ansicht"].as_str().unwrap().to_string()
            })
            .collect();
        assert_eq!(ansichten, ["sitzung-1-a", "sitzung-1-b", "sitzung-2-a"]);
    }

    #[test]
    fn http_usage_extrahiert_gemini_anthropic_openai_und_spiegel_uebernimmt_sie() {
        let gemini_json = r#"{"usageMetadata":{"promptTokenCount":400,"cachedContentTokenCount":300,"candidatesTokenCount":120,"thoughtsTokenCount":55}}"#;
        assert_eq!(
            http_usage(gemini_json.as_bytes()),
            Some(HttpUsage {
                eingabe: Some(400),
                ausgabe: Some(120),
                cache_treffer: Some(300),
                thinking: Some(55),
            })
        );

        let gemini_sse = concat!(
            r#"data: {"usageMetadata":{"promptTokenCount":400,"candidatesTokenCount":10}}"#,
            "\n\n",
            r#"data: {"usageMetadata":{"promptTokenCount":400,"cachedContentTokenCount":250,"candidatesTokenCount":95,"thoughtsTokenCount":31}}"#,
            "\n\n",
        );
        assert_eq!(
            http_usage(gemini_sse.as_bytes()),
            Some(HttpUsage {
                eingabe: Some(400),
                ausgabe: Some(95),
                cache_treffer: Some(250),
                thinking: Some(31),
            })
        );

        let anthropic_sse = concat!(
            "event: message_start\n",
            r#"data: {"type":"message_start","message":{"usage":{"input_tokens":10,"cache_read_input_tokens":80,"cache_creation_input_tokens":10,"output_tokens":1}}}"#,
            "\n\n",
            r#"data: {"type":"message_delta","usage":{"output_tokens":42}}"#,
            "\n\n",
        );
        assert_eq!(
            http_usage(anthropic_sse.as_bytes()),
            Some(HttpUsage {
                eingabe: Some(100),
                ausgabe: Some(42),
                cache_treffer: Some(80),
                thinking: None,
            })
        );

        let anthropic_json = r#"{"usage":{"input_tokens":50,"output_tokens":17}}"#;
        assert_eq!(
            http_usage(anthropic_json.as_bytes()),
            Some(HttpUsage {
                eingabe: Some(50),
                ausgabe: Some(17),
                cache_treffer: None,
                thinking: None,
            })
        );

        let openai_responses_sse = r#"data: {"type":"response.completed","response":{"usage":{"input_tokens":500,"output_tokens":88,"input_tokens_details":{"cached_tokens":200},"output_tokens_details":{"reasoning_tokens":24}}}}"#;
        assert_eq!(
            http_usage(openai_responses_sse.as_bytes()),
            Some(HttpUsage {
                eingabe: Some(500),
                ausgabe: Some(88),
                cache_treffer: Some(200),
                thinking: Some(24),
            })
        );

        let openai_chat_json = r#"{"usage":{"prompt_tokens":120,"completion_tokens":33,"prompt_tokens_details":{"cached_tokens":60},"completion_tokens_details":{"reasoning_tokens":11}}}"#;
        assert_eq!(
            http_usage(openai_chat_json.as_bytes()),
            Some(HttpUsage {
                eingabe: Some(120),
                ausgabe: Some(33),
                cache_treffer: Some(60),
                thinking: Some(11),
            })
        );

        // SpiegelZeile uses HTTP usage as fallback when cli_usage is absent.
        let zug_http = GlasboxPuffer::default().aufnehmen(http(gemini_json), None);
        let spiegel_http = serde_json::to_value(SpiegelZeile::aus_zug(
            &zug_http,
            Some(gemini_json.as_bytes()),
            Some("tutor".into()),
        ))
        .unwrap();
        assert_eq!(spiegel_http["tokens"]["eingabe"], 400);
        assert_eq!(spiegel_http["tokens"]["ausgabe"], 120);
        assert_eq!(spiegel_http["tokens"]["cache_treffer"], 300);
        assert_eq!(spiegel_http["tokens"]["thinking"], 55);

        // CLI usage keeps precedence on CliSubprocessStdio turns.
        let zug_cli = GlasboxPuffer::default().aufnehmen(
            GlasboxRohZug::Cli(CliSubprozessAufnahme {
                programm: "claude".into(),
                flags: vec![],
                modell: "claude-sonnet".into(),
                stdin: Bytes::from_static(b"hi"),
                stdout_jsonl: Bytes::from_static(gemini_json.as_bytes()),
                stdout_gekappt: false,
                usage: Some(CliUsage {
                    tokens_ein: 77,
                    tokens_aus: 19,
                    cache_treffer: Some(50),
                    thinking_tokens: Some(7),
                }),
                dauer_ms: 10,
                erstes_wort_ms: None,
                exit_code: Some(0),
                fehler: None,
                lauf_id: None,
            }),
            None,
        );
        let spiegel_cli = serde_json::to_value(SpiegelZeile::aus_zug(
            &zug_cli,
            Some(gemini_json.as_bytes()),
            None,
        ))
        .unwrap();
        assert_eq!(spiegel_cli["tokens"]["eingabe"], 77);
        assert_eq!(spiegel_cli["tokens"]["ausgabe"], 19);
        assert_eq!(spiegel_cli["tokens"]["cache_treffer"], 50);
        assert_eq!(spiegel_cli["tokens"]["thinking"], 7);
    }

    #[test]
    fn quelle_melde_reicht_aktive_ansicht_aus_assembler_kontext_durch() {
        assert_eq!(
            ansicht_aus_kontext("sitzung-a:brett:Gespraech").as_deref(),
            Some("brett")
        );
        assert_eq!(
            ansicht_aus_kontext(":tutor:Gespraech").as_deref(),
            Some("tutor")
        );
        assert_eq!(
            ansicht_aus_kontext("sitzung-1:claude-cli:Gespraech").as_deref(),
            Some("claude-cli")
        );
        assert_eq!(ansicht_aus_kontext("sitzung-a::Gespraech"), None);

        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("brainfog").join(SPIEGEL_DATEI);
        let spiegel = CacheSpiegel::neu(Some(pfad.clone()), true);
        let dienst = GlasboxDienst::<tauri::test::MockRuntime>::starten(64);
        let quelle = dienst.quelle();

        let gemini_antwort = r#"{"usageMetadata":{"promptTokenCount":90,"cachedContentTokenCount":60,"candidatesTokenCount":35,"thoughtsTokenCount":12}}"#;
        let zug = {
            let mut p = quelle.puffer.lock().unwrap();
            p.aufnehmen(http(gemini_antwort), None);
            p.aufnehmen(
                GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                    modell: "test-modell".into(),
                    anbieter: None,
                    kontext_schluessel: Some("sitzung-a:brett:Gespraech".into()),
                    runden_anzahl: 1,
                    bericht: ZugAssemblerBericht::default(),
                    zeit_ms: 1_000,
                    lauf_id: None,
                }),
                None,
            )
        };
        spiegel.spiegeln(quelle.spiegel_zeile(&zug));
        spiegel.warte_leer();

        let inhalt = fs::read_to_string(&pfad).unwrap();
        let obj: serde_json::Value = serde_json::from_str(inhalt.trim()).unwrap();
        assert_eq!(obj["aktive_ansicht"], "brett");
        assert_eq!(obj["tokens"]["eingabe"], 90);
        assert_eq!(obj["tokens"]["ausgabe"], 35);
        assert_eq!(obj["tokens"]["cache_treffer"], 60);
        assert_eq!(obj["tokens"]["thinking"], 12);
    }

    #[test]
    fn spiegel_sortiert_nachtraegliches_seq_update_innerhalb_laufender_sitzung_ein() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("brainfog").join(SPIEGEL_DATEI);

        // Previous session entries stay untouched in front.
        let s1 = CacheSpiegel::neu(Some(pfad.clone()), true);
        let mut p1 = GlasboxPuffer::default();
        for ansicht in ["alt-1", "alt-2"] {
            let zug = p1.aufnehmen(http("{}"), None);
            s1.spiegeln(SpiegelZeile::aus_zug(&zug, None, Some(ansicht.into())));
        }
        s1.warte_leer();

        // New session writes seq 3, then late seq 1, then seq 2, then enriches seq 1 in place.
        let s2 = CacheSpiegel::neu(Some(pfad.clone()), true);
        let mut p2 = GlasboxPuffer::default();
        let z1 = p2.aufnehmen(http("{}"), None);
        let z2 = p2.aufnehmen(http("{}"), None);
        let z3 = p2.aufnehmen(http("{}"), None);
        assert_eq!((z1.seq, z2.seq, z3.seq), (1, 2, 3));

        s2.spiegeln(SpiegelZeile::aus_zug(&z3, None, Some("neu-3".into())));
        s2.spiegeln(SpiegelZeile::aus_zug(&z1, None, Some("neu-1".into())));
        s2.spiegeln(SpiegelZeile::aus_zug(&z2, None, Some("neu-2".into())));
        s2.spiegeln(SpiegelZeile::aus_zug(
            &z1,
            None,
            Some("neu-1-aktualisiert".into()),
        ));
        s2.warte_leer();

        let inhalt = fs::read_to_string(&pfad).unwrap();
        let paare: Vec<(u64, String)> = inhalt
            .lines()
            .map(|z| {
                let v: serde_json::Value = serde_json::from_str(z).unwrap();
                (
                    v["seq"].as_u64().unwrap(),
                    v["aktive_ansicht"].as_str().unwrap().to_string(),
                )
            })
            .collect();
        assert_eq!(
            paare,
            [
                (1, "alt-1".to_string()),
                (2, "alt-2".to_string()),
                (1, "neu-1-aktualisiert".to_string()),
                (2, "neu-2".to_string()),
                (3, "neu-3".to_string()),
            ]
        );
    }
}
